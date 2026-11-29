// Thin typed wrapper over the Tauri commands in src-tauri/src/lib.rs.
// In a plain browser (npm run dev without Tauri) `isTauri` is false and the UI offers the demo clip.

import type { KeepRange, Transcript } from '../types.ts';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export interface MediaInfo {
  path: string;
  duration: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface ModelStatus {
  id: string;
  label: string;
  sizeMb: number;
  multilingual: boolean;
  note: string;
  installed: boolean;
  path: string;
}

export interface GpuStatus {
  supported: boolean; // the CUDA pack exists for this platform (Windows x64)
  nvidia: boolean; // an NVIDIA driver was detected
  installed: boolean;
  downloading: boolean; // an install is running (possibly started before this screen was re-opened)
  downloadMb: number;
  release: string;
  dir: string;
}

export interface Progress {
  stage: 'model' | 'extract' | 'transcribe' | 'export' | 'gpu';
  progress: number; // 0..1, -1 = indeterminate
  message: string;
}

export interface ExportOptions {
  input: string;
  output: string;
  ranges: KeepRange[];
  aspect: string;
  assPath?: string | null;
  preferNvenc?: boolean;
}

export interface ExportResult {
  output: string;
  encoder: string;
  duration: number;
  width: number | null;
  height: number | null;
}

async function core() {
  return import('@tauri-apps/api/core');
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await core();
  return invoke<T>(cmd, args);
}

export const backend = {
  probe: (path: string) => call<MediaInfo>('probe_media', { path }),
  listModels: () => call<ModelStatus[]>('list_models'),
  gpuStatus: () => call<GpuStatus>('gpu_status'),
  installGpuPack: () => call<string>('install_gpu_pack'),
  cancelGpuPack: () => call<void>('cancel_gpu_pack'),
  transcribe: (path: string, model: string, language?: string, silenceThreshold = 0.5) =>
    call<Transcript>('transcribe', { path, model, language: language ?? null, silenceThreshold }),
  cancelTranscription: () => call<boolean>('cancel_transcription'),
  peaks: (path: string, buckets = 1600) => call<number[]>('waveform_peaks', { path, buckets }),
  exportVideo: (options: ExportOptions) => call<ExportResult>('export_video', { options }),
  writeText: (path: string, contents: string) => call<void>('write_text_file', { path, contents }),
  readText: (path: string) => call<string>('read_text_file', { path }),
  scratchPath: (name: string) => call<string>('scratch_path', { name }),
};

export async function onProgress(cb: (p: Progress) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  return listen<Progress>('cutword://progress', (e) => cb(e.payload));
}

/** URL the <video> element can play for a local file. */
export async function mediaUrl(path: string): Promise<string> {
  if (!isTauri) return path;
  const { convertFileSrc } = await core();
  return convertFileSrc(path);
}

const MEDIA_EXT = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'];

export function isMediaPath(p: string): boolean {
  const ext = p.split('.').pop()?.toLowerCase() ?? '';
  return MEDIA_EXT.includes(ext);
}

export async function pickMedia(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({
    multiple: false,
    directory: false,
    filters: [
      { name: 'Video or audio', extensions: MEDIA_EXT },
      { name: 'Cutword project', extensions: ['json'] },
    ],
  });
  return typeof r === 'string' ? r : null;
}

export async function pickProject(): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, filters: [{ name: 'Cutword project', extensions: ['json'] }] });
  return typeof r === 'string' ? r : null;
}

export async function pickSave(defaultPath: string, name: string, ext: string): Promise<string | null> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({ defaultPath, filters: [{ name, extensions: [ext] }] });
}

export async function onFileDrop(cb: (paths: string[]) => void, onHover: (over: boolean) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  return getCurrentWebview().onDragDropEvent((e) => {
    const p = e.payload;
    if (p.type === 'enter' || p.type === 'over') onHover(true);
    else if (p.type === 'leave') onHover(false);
    else if (p.type === 'drop') {
      onHover(false);
      cb(p.paths);
    }
  });
}

export async function setWindowTitle(title: string) {
  if (!isTauri) {
    document.title = title;
    return;
  }
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().setTitle(title);
}

export function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

export function stripExt(p: string): string {
  return p.replace(/\.[^.\\/]+$/, '');
}
