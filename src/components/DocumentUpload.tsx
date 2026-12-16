import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Upload, FileText, Image as ImageIcon, Trash2, Download,
  Loader2, AlertCircle, X,
} from 'lucide-react';
import {
  uploadPlayerFile, fetchPlayerFiles, deletePlayerFile,
  formatFileSize, type UploadedFile, UploadError,
} from '@/lib/uploads';
import { documentUploadCopy, uploadErrorCopy } from '@/lib/upload-copy';
import { ConfirmDialog } from '@/components/ui';
import type { Lang } from '@/types';

interface DocumentUploadProps {
  canDelete: boolean;
  onPhotoChange?: (url: string) => void;
  playerId: string;
  category: 'photo' | 'document';
  lang: Lang;
  label?: string;
  compact?: boolean;
}

export function DocumentUpload({ canDelete, onPhotoChange, playerId, category, lang, label, compact }: DocumentUploadProps) {
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UploadedFile | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const copy = documentUploadCopy(lang, category);
  const isPhoto = category === 'photo';

  const load = useCallback(async () => {
    setLoading(true);
    const next = await fetchPlayerFiles(playerId, category);
    setFiles(next);
    setLoading(false);
    return next;
  }, [playerId, category]);

  useEffect(() => { void load(); }, [load]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError('');
    setUploading(true);
    try {
      for (const file of Array.from(fileList)) {
        await uploadPlayerFile(playerId, file, category);
      }
      const next = await load();
      onPhotoChange?.(next[0]?.publicUrl ?? '');
    } catch (err) {
      const message = err instanceof UploadError ? err.message : 'Upload error';
      setError(uploadErrorCopy(message, lang));
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const handleDelete = async () => {
    if (!canDelete || !deleteTarget || deleteTarget.playerId !== playerId) return;
    setError('');
    try {
      await deletePlayerFile(deleteTarget);
      const remaining = files.filter(file => file.id !== deleteTarget.id);
      setFiles(remaining);
      onPhotoChange?.(remaining[0]?.publicUrl ?? '');
      setDeleteTarget(null);
    } catch (err) {
      const message = err instanceof UploadError ? err.message : 'Delete error';
      setError(uploadErrorCopy(message, lang));
      setDeleteTarget(null);
    }
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    void handleFiles(event.dataTransfer.files);
  };
  const accept = category === 'photo' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,image/png';

  return (
    <div className="space-y-3" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {label && (
        <div className="flex items-center gap-2">
          {isPhoto ? <ImageIcon className="h-4 w-4 text-brand-500" /> : <FileText className="h-4 w-4 text-blue-500" />}
          <h4 className="text-sm font-black text-slate-900 dark:text-white">{label}</h4>
          <span className="text-[10px] text-slate-400 font-semibold">{copy.fileCount(files.length)}</span>
        </div>
      )}
      <div
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={`relative cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition ${
          dragOver
            ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20'
            : 'border-slate-200 dark:border-slate-700 hover:border-brand-400 dark:hover:border-brand-600'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple
          onChange={(event) => { void handleFiles(event.target.files); }}
          className="hidden"
        />
        {uploading ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <Loader2 className="h-6 w-6 text-brand-500 animate-spin" />
            <p className="text-xs font-bold text-slate-500">{copy.uploading}</p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 py-1">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${isPhoto ? 'bg-brand-100 dark:bg-brand-900/30 text-brand-600' : 'bg-blue-100 dark:bg-blue-900/30 text-blue-600'}`}>
              <Upload className="h-4 w-4" />
            </div>
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">{copy.dropPrompt}</p>
            <p className="text-[10px] text-slate-400">{copy.guidance}</p>
          </div>
        )}
      </div>
      {error && (
        <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/30 text-red-600 dark:text-red-400 text-xs font-semibold">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label={copy.closeError} className="shrink-0 mr-auto"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {loading ? (
        <div className="flex items-center justify-center py-3" aria-label={lang === 'ar' ? 'جارٍ تحميل الملفات' : 'Loading files'}>
          <Loader2 className="h-5 w-5 text-slate-400 animate-spin" />
        </div>
      ) : files.length === 0 ? (
        <p className="text-center text-[11px] text-slate-400 py-2">{copy.empty}</p>
      ) : (
        <div className={isPhoto && !compact ? 'grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2' : 'space-y-2'}>
          {files.map((file) => (
            <FileCard key={file.id} file={file} isPhoto={isPhoto} onDelete={canDelete ? () => setDeleteTarget(file) : undefined} compact={compact} lang={lang} />
          ))}
        </div>
      )}
      {canDelete && deleteTarget && createPortal(<ConfirmDialog
        open
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title={copy.deleteTitle}
        message={copy.deleteMessage(deleteTarget?.fileName ?? '')}
        confirmLabel={copy.delete}
        cancelLabel={copy.cancel}
      />, document.body)}
    </div>
  );
}

function FileCard({ file, isPhoto, onDelete, compact, lang }: {
  file: UploadedFile;
  isPhoto: boolean;
  onDelete?: () => void;
  compact?: boolean;
  lang: Lang;
}) {
  const isPdf = file.fileType === 'application/pdf';
  const copy = documentUploadCopy(lang, isPhoto ? 'photo' : 'document');
  if (isPhoto && !compact) {
    return (
      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
        <img src={file.publicUrl} alt={file.fileName} className="w-full aspect-square object-contain bg-slate-100 dark:bg-slate-950" />
        <div className="flex flex-wrap p-1 items-center justify-center gap-1">
          <a href={file.publicUrl} download={file.fileName} className="p-2 rounded-lg bg-white/90 text-slate-700 hover:bg-white transition cursor-pointer" title={copy.download} aria-label={copy.download}>
            <Download className="h-3.5 w-3.5" />
          </a>
          {onDelete && <button type="button" onClick={onDelete} className="inline-flex items-center gap-1 p-2 rounded-lg text-xs font-bold bg-red-600 text-white hover:bg-red-700 transition cursor-pointer" title={copy.delete} aria-label={copy.delete}>
            <Trash2 className="h-3.5 w-3.5" />{copy.delete}
          </button>}
        </div>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
      <div className={`shrink-0 w-9 h-9 rounded-lg flex items-center justify-center ${isPdf ? 'bg-red-100 dark:bg-red-900/30 text-red-600' : 'bg-blue-100 dark:bg-blue-900/30 text-blue-600'}`}>
        {isPdf ? <FileText className="h-4 w-4" /> : <ImageIcon className="h-4 w-4" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">{file.fileName}</p>
        <p className="text-[10px] text-slate-400">{formatFileSize(file.fileSize)}</p>
      </div>
      <a href={file.publicUrl} download={file.fileName} target="_blank" rel="noopener noreferrer" className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer" title={copy.download} aria-label={copy.download}>
        <Download className="h-3.5 w-3.5" />
      </a>
      {onDelete && <button type="button" onClick={onDelete} className="inline-flex shrink-0 items-center gap-1 p-2 rounded-lg text-xs font-bold text-red-700 bg-red-50 hover:bg-red-100 dark:bg-red-950 dark:text-red-300 transition cursor-pointer" title={copy.delete} aria-label={copy.delete}>
        <Trash2 className="h-3.5 w-3.5" />{copy.delete}
      </button>}
    </div>
  );
}
