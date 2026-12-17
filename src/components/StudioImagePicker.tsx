import { useEffect, useRef, useState } from 'react';
import { validateContentFile } from '@/lib/studio-media';
import type { Lang } from '@/types';

type Frame = 'original' | 'square' | 'wide';
const ratioFor = (frame: Frame) => frame === 'square' ? 1 : 16 / 9;

async function cropJpeg(file: File, frame: Frame): Promise<File> {
  if (frame === 'original') return file;
  if (file.type !== 'image/jpeg') throw new Error('قص الصور متاح لملفات JPG فقط.');
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const ratio = ratioFor(frame);
    const w = Math.min(image.width, image.height * ratio);
    const h = w / ratio;
    const scale = Math.min(1, 1600 / w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذّر تجهيز الصورة.');
    ctx.drawImage(image, (image.width - w) / 2, (image.height - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    if (!blob || blob.type !== 'image/jpeg') throw new Error('تعذّر قص الصورة.');
    return new File([blob], file.name, { type: 'image/jpeg' });
  } finally {
    image.close();
  }
}

export function StudioImagePicker({ label, lang, disabled, onImage }: { label: string; lang: Lang; disabled: boolean; onImage: (file: File) => Promise<void> }) {
  const ar = lang === 'ar';
  const [file, setFile] = useState<File|null>(null);
  const [url, setUrl] = useState('');
  const [frame, setFrame] = useState<Frame>('original');
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);
  const cropGuard = useRef(false);
  useEffect(()=>{
    if (!file) {setUrl('');return;}
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  },[file]);
  return <div className="space-y-2">
    <label className="block text-sm font-bold">
      <span className="block">{label}</span>
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled||processing} onChange={event=>{
        const picked=event.target.files?.[0];
        event.target.value='';
        if (picked) {
          setFrame('original');setError('');
          if (picked.size>5*1024*1024) {setFile(null);setError(ar?'أقصى حجم للصورة ٥ ميجابايت.':'Maximum image size is 5 MB.');}
          else setFile(picked);
        }
      }}/>
    </label>
    {file && url && <div className="space-y-2 rounded-lg border border-slate-300 p-2 dark:border-slate-600">
      <div className="mx-auto max-w-64 overflow-hidden rounded-lg" style={frame==='original'?undefined:{aspectRatio:ratioFor(frame)}}>
        <img src={url} alt={ar?'معاينة الصورة قبل الرفع':'Image preview before upload'}
          className={frame==='original'?'max-h-64 w-full object-contain':'h-full w-full object-cover'} />
      </div>
      {file.type==='image/jpeg'&&typeof createImageBitmap==='function'&&<label className="block text-sm">
        {ar?'قص الصورة':'Crop image'}
        <select className="ms-2 rounded border bg-transparent p-1" value={frame} disabled={disabled||processing} onChange={event=>setFrame(event.target.value as Frame)}>
          <option value="original">{ar?'الأصلية':'Original'}</option>
          <option value="square">{ar?'مربع':'Square'}</option>
          <option value="wide">{ar?'عريض':'Wide'}</option>
        </select>
      </label>}
      <button type="button" disabled={disabled||processing} className="rounded bg-red-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50" onClick={async()=>{
        if(cropGuard.current)return;
        cropGuard.current=true;setError('');setProcessing(true);
        try {await validateContentFile(file,false);await onImage(await cropJpeg(file,frame));setFile(null);}
        catch(e){setError(e instanceof Error?e.message:(ar?'تعذّر رفع الصورة.':'Unable to upload the image.'));}
        finally{cropGuard.current=false;setProcessing(false);}
      }}>{ar?'اعتماد الصورة ورفعها للمسودة':'Apply image and upload to draft'}</button>
      <button type="button" disabled={processing} className="ms-3 text-sm underline" onClick={()=>{setFile(null);setError('');}}>{ar?'إلغاء':'Cancel'}</button>
    </div>}
    {error&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
  </div>;
}
