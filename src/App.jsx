
import React, { useState, useRef } from 'react';
import { toPng } from 'html-to-image';
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';

const mediaTypeFromName = (name) => {
  const extension = name.split('.').pop()?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') return 'image';
  if (extension === 'mp4' || extension === 'mov') return 'video';
  return null;
};

const ctaOptions = ['Sign up', 'Contact us', 'Get updates', 'Subscribe', 'Watch more', 'Learn more'];

export default function FacebookAdPreviewBuilder() {
  const previewRef = useRef(null);
  const fileInputRef = useRef(null);
  const creativeInputRef = useRef(null);
  const nativeApp = isTauri();
  const [pageName, setPageName] = useState('Elementary Educators');
  const [primaryText, setPrimaryText] = useState('Help students thrive with evidence-based classroom resources and professional learning opportunities.');
  const [headline, setHeadline] = useState('Support Every Learner');
  const [description, setDescription] = useState('Explore resources today.');
  const [cta, setCta] = useState('Learn more');
  const [mediaUrl, setMediaUrl] = useState(null);
  const [imageItems, setImageItems] = useState([]);
  const [mediaType, setMediaType] = useState(null);
  const [mediaName, setMediaName] = useState('');
  const [logoUrl, setLogoUrl] = useState(null);  
  const [websiteUrl, setWebsiteUrl] = useState('yourwebsite.com');
  const [nativeVideoPath, setNativeVideoPath] = useState(null);
  const [videoInfo, setVideoInfo] = useState(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');

  const saveProject = () => {
    const project = {
      pageName,
      primaryText,
      headline,
      description,
      websiteUrl,      
      cta
    };
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'facebook-ad-project.json';
    a.click();
  };


  const loadProject = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;


    const reader = new FileReader();
    reader.onload = (event) => {
      const data = JSON.parse(event.target.result);
      setPageName(data.pageName || '');
      setPrimaryText(data.primaryText || '');
      setHeadline(data.headline || '');
      setDescription(data.description || '');
      setWebsiteUrl(data.websiteUrl || '');
      setCta(ctaOptions.includes(data.cta) ? data.cta : 'Learn more');
    };
    reader.readAsText(file);
  };


  const uploadMedia = (e, setFn) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setFn(url);
  };

  const countStyle = (count, rec, max) =>
    count > max ? 'text-red-600' : count > rec ? 'text-amber-600' : 'text-green-600';

  const truncateForPreview = (text, max) =>
    text.length > max ? `${text.slice(0, max)}…` : text;

  const previewHeadline = truncateForPreview(headline, 40);
  const previewDescription = truncateForPreview(description, 30);

  const chooseNativeCreative = async () => {
    setExportError('');
    setExportStatus('');

    try {
      const selectedPaths = await open({
        multiple: true,
        filters: [{ name: 'Ad creative', extensions: ['jpg', 'jpeg', 'png', 'mp4', 'mov'] }],
      });

      if (!selectedPaths) return;

      const paths = Array.isArray(selectedPaths) ? selectedPaths : [selectedPaths];
      const selectedFiles = paths.map((path) => {
        const name = path.split(/[\\/]/).pop() || path;
        return { path, name, type: mediaTypeFromName(name) };
      });
      if (selectedFiles.some((file) => !file.type)) {
        throw new Error('Choose a JPG, PNG, MP4, or MOV file.');
      }
      if (selectedFiles.length > 1 && selectedFiles.some((file) => file.type === 'video')) {
        throw new Error('Choose multiple images or a single video.');
      }

      const [selectedFile] = selectedFiles;
      setMediaUrl(convertFileSrc(selectedFile.path));
      setMediaType(selectedFile.type);
      setMediaName(selectedFiles.length > 1 ? `${selectedFiles.length} images selected` : selectedFile.name);
      setImageItems(
        selectedFile.type === 'image'
          ? selectedFiles.map(({ path, name }) => ({ url: convertFileSrc(path), name }))
          : [],
      );
      setNativeVideoPath(selectedFile.type === 'video' ? selectedFile.path : null);
      setVideoInfo(null);
      if (selectedFile.type === 'video') {
        const metadata = await invoke('probe_video', { inputPath: selectedFile.path });
        setVideoInfo(metadata);
        setExportStatus(`Ready · ${metadata.width} × ${metadata.height} · ${metadata.duration.toFixed(1)} seconds`);
      } else {
        setExportStatus(
          selectedFiles.length > 1
            ? `${selectedFiles.length} images ready to export as PNG.`
            : 'Image ready to export as PNG.',
        );
      }
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    }
  };

  const chooseCreative = () => {
    if (nativeApp) {
      chooseNativeCreative();
    } else {
      creativeInputRef.current?.click();
    }
  };

  const uploadCreative = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const selectedFiles = files.map((file) => ({
      file,
      type: mediaTypeFromName(file.name),
    }));
    if (selectedFiles.some(({ type }) => !type)) {
      setExportError('Choose a JPG, PNG, MP4, or MOV file.');
      return;
    }
    if (selectedFiles.length > 1 && selectedFiles.some(({ type }) => type === 'video')) {
      setExportError('Choose multiple images or a single video.');
      return;
    }

    const [selectedFile] = selectedFiles;
    const urls = selectedFile.type === 'image'
      ? selectedFiles.map(({ file }) => ({ url: URL.createObjectURL(file), name: file.name }))
      : [];
    setMediaUrl(urls[0]?.url || URL.createObjectURL(selectedFile.file));
    setMediaType(selectedFile.type);
    setMediaName(selectedFiles.length > 1 ? `${selectedFiles.length} images selected` : selectedFile.file.name);
    setImageItems(urls);
    setNativeVideoPath(null);
    setVideoInfo(null);
    setExportError('');
    setExportStatus(
      selectedFile.type === 'image'
        ? selectedFiles.length > 1
          ? `${selectedFiles.length} images ready to export as PNG.`
          : 'Image ready to export as PNG.'
        : '',
    );
  };

  const exportVideo = async () => {
    if (!nativeVideoPath || !videoInfo || !previewRef.current) {
      setExportError('Choose a valid MP4 or MOV file before exporting.');
      return;
    }

    setIsExporting(true);
    setExportError('');
    setExportStatus('Rendering MP4…');

    try {
      const outputPath = await save({
        defaultPath: 'facebook-ad.mp4',
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
      });
      if (!outputPath) {
        setExportStatus('');
        return;
      }
      if (!outputPath.toLowerCase().endsWith('.mp4')) {
        throw new Error('Choose an output filename ending in .mp4.');
      }

      const preview = previewRef.current;
      const videoElement = preview.querySelector('video');
      if (!videoElement) {
        throw new Error('Could not find the video in the ad preview.');
      }

      await waitForPreviewVideo(preview);
      const previewBounds = preview.getBoundingClientRect();
      const creativeBounds = videoElement.getBoundingClientRect();
      const capturedLayout = await toPng(preview, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
      });
      const overlayImage = new Image();
      overlayImage.src = capturedLayout;
      await overlayImage.decode();
      const canvas = document.createElement('canvas');
      canvas.width = overlayImage.naturalWidth;
      canvas.height = overlayImage.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) {
        throw new Error('Could not prepare the video ad layout for export.');
      }
      context.drawImage(overlayImage, 0, 0);

      const creativeRect = {
        x: Math.round((creativeBounds.left - previewBounds.left) * canvas.width / previewBounds.width),
        y: Math.round((creativeBounds.top - previewBounds.top) * canvas.height / previewBounds.height),
        width: Math.round(creativeBounds.width * canvas.width / previewBounds.width),
        height: Math.round(creativeBounds.height * canvas.height / previewBounds.height),
      };
      if (creativeRect.width < 1 || creativeRect.height < 1) {
        throw new Error('Could not determine the video area in the ad preview.');
      }
      context.clearRect(creativeRect.x, creativeRect.y, creativeRect.width, creativeRect.height);
      const overlayDataUrl = canvas.toDataURL('image/png');

      await invoke('export_video', {
        inputPath: nativeVideoPath,
        outputPath,
        overlayDataUrl,
        creativeRect,
      });
      setExportStatus('MP4 exported successfully.');
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
      setExportStatus('');
    } finally {
      setIsExporting(false);
    }
  };

  const exportPreviewPng = async () => {
    if (!previewRef.current) return;

    setIsExporting(true);
    setExportStatus('');
    setExportError('');

    try {
      let outputPath;
      if (nativeApp) {
        outputPath = await save({
          defaultPath: 'meta-ad-preview.png',
          filters: [{ name: 'PNG Image', extensions: ['png'] }],
        });
        if (!outputPath) return;
        if (!outputPath.toLowerCase().endsWith('.png')) {
          throw new Error('Choose an output filename ending in .png.');
        }
      }

      await waitForPreviewVideo(previewRef.current);
      const pngDataUrl = await toPng(previewRef.current, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
      });

      if (nativeApp) {
        await invoke('save_png', { outputPath, pngDataUrl });
      } else {
        const pngBlob = await (await fetch(pngDataUrl)).blob();
        const downloadUrl = URL.createObjectURL(pngBlob);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = 'meta-ad-preview.png';
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      }

      setExportStatus('PNG exported successfully.');
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : error instanceof Event
            ? 'Could not render the PNG preview. Check the selected creative and try again.'
            : String(error),
      );
    } finally {
      setIsExporting(false);
    }
  };

  const exportCreative = () => {
    if (mediaType === 'video') {
      if (!nativeApp) {
        setExportError('MP4 export is available in the Mac app.');
        return;
      }
      return exportVideo();
    }
    if (mediaType === 'image') return exportPreviewPng();
  };

  const waitForPreviewVideo = async (preview) => {
    const video = preview.querySelector('video');
    if (!video || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return;

    await new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('The video is still loading. Try exporting again when its preview is visible.'));
      }, 15000);
      const cleanup = () => {
        window.clearTimeout(timeout);
        video.removeEventListener('loadeddata', onLoaded);
        video.removeEventListener('error', onError);
      };
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error('Could not load a video frame for the PNG preview.'));
      };

      video.addEventListener('loadeddata', onLoaded, { once: true });
      video.addEventListener('error', onError, { once: true });
    });
  };


  return (
    <div className='min-h-screen bg-[#f0f2f5] p-6'>
      <div className='grid lg:grid-cols-[320px_1fr] gap-6 max-w-[1200px] mx-auto items-start'>


        <div className='bg-white rounded-xl p-4 border space-y-4 h-fit'>
          <h2 className='text-xl font-bold'>Meta Ad Preview Builder</h2>


<label className="block">
  <span className="text-sm font-medium block mb-2">
    Page Logo
  </span>
 
  <div className="border rounded-xl p-4 flex items-center gap-3 hover:bg-slate-50 cursor-pointer">
    {logoUrl ? (
      <img
        src={logoUrl}
        className="w-12 h-12 rounded-full object-cover"
      />
    ) : (
      <div className="w-12 h-12 rounded-full bg-slate-200" />
    )}
 
    <div>
      <div className="font-medium">
        Upload Logo
      </div>
      <div className="text-xs text-slate-500">
        Square image recommended
      </div>
    </div>
  </div>
 
  <input
    type="file"
    accept=".jpg,.png"
    onChange={(e) => uploadMedia(e, setLogoUrl)}
    className="hidden"
  />
</label>

          <input
            className='w-full border p-2 rounded'
            value={pageName}
            onChange={(e) => setPageName(e.target.value)}
            placeholder='Page Name'
          />


<div className="flex items-center justify-between">
  <label className="text-sm font-medium">Primary Text</label>
  <span className={`text-xs ${countStyle(primaryText.length,125,250)}`}>{primaryText.length} / 125</span>
</div>
<textarea
  className="w-full border p-2 rounded min-h-[120px]"
  value={primaryText}
  onChange={(e) => setPrimaryText(e.target.value)}
  placeholder="Primary Text"
/>

<div className="flex items-center justify-between">
  <label className="text-sm font-medium">Headline</label>
  <span className={`text-xs ${countStyle(headline.length,40,60)}`}>{headline.length} / 40</span>
</div>
<input
  className="w-full border p-2 rounded"
  value={headline}
  onChange={(e) => setHeadline(e.target.value)}
  placeholder="Headline"
/>

<div className="flex items-center justify-between">
  <label className="text-sm font-medium">Description</label>
  <span className={`text-xs ${countStyle(description.length,30,50)}`}>{description.length} / 30</span>
</div>
<input
  className="w-full border p-2 rounded"
  value={description}
  onChange={(e) => setDescription(e.target.value)}
  placeholder="Description"
/>

<label className="text-sm font-medium block">Website URL</label>
<input
  className="w-full border p-2 rounded"
  value={websiteUrl}
  onChange={(e) => setWebsiteUrl(e.target.value)}
  placeholder="Website URL"
/>

<label className="text-sm font-medium block">CTA Button Label</label>
<select
  className="w-full border p-2 rounded"
  value={cta}
  onChange={(e) => setCta(e.target.value)}
>
  {ctaOptions.map((option) => (
    <option key={option} value={option}>{option}</option>
  ))}
</select>

          
<div className="block">
  <span className="text-sm font-medium block mb-2">
    Creative (JPG, PNG, MP4, or MOV)
  </span>

  <button
    type="button"
    onClick={chooseCreative}
    className="w-full border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-blue-500 hover:bg-blue-50 cursor-pointer transition-all"
  >
    <div className="text-3xl mb-2">📷</div>
 
    <div className="font-medium text-slate-700">
      {mediaName || 'Upload Creative'}
    </div>
 
    <div className="text-sm text-slate-500 mt-1">
      JPG, PNG, MP4, or MOV
    </div>

    <div className="text-xs text-slate-500 mt-1">
      Select multiple images for a carousel, or choose one video
    </div>

    <div className="text-xs text-slate-400 mt-2">
      Click to browse
    </div>
  </button>
 
  <input
    type="file"
    ref={creativeInputRef}
    accept=".jpg,.jpeg,.png,.mp4,.mov"
    multiple
    onChange={uploadCreative}
    className="hidden"
  />
</div>

          <div className="border rounded-xl p-3 space-y-3">
            <div>
              <div className="font-medium">Export ad</div>
              <div className="text-xs text-slate-500">
                {mediaType === 'video'
                  ? 'Render the video inside the full ad placement with copy, branding, and controls.'
                  : imageItems.length > 1
                    ? 'Export the full Meta ad placement, including each carousel card.'
                  : 'Export the full Meta ad placement, including copy, logo, and UI.'}
              </div>
            </div>
            <button
              type="button"
              onClick={exportCreative}
              disabled={!mediaType || isExporting || (mediaType === 'video' && (!nativeApp || !videoInfo))}
              className="w-full bg-blue-600 text-white p-2 rounded disabled:opacity-60"
            >
              {isExporting
                ? 'Exporting…'
                : mediaType === 'video'
                  ? 'Export MP4'
                  : mediaType === 'image'
                    ? 'Export PNG'
                    : 'Choose a creative'}
            </button>
            {mediaType === 'video' && !nativeApp && (
              <p className="text-xs text-amber-700">MP4 export is available in the Mac app.</p>
            )}
            {exportStatus && <p role="status" className="text-xs text-slate-600">{exportStatus}</p>}
            {exportError && <p role="alert" className="text-xs text-red-600">{exportError}</p>}
          </div>

          <button onClick={saveProject} className='w-full bg-slate-700 text-white p-2 rounded'>Save Project</button>


          <button onClick={() => fileInputRef.current?.click()} className='w-full bg-slate-200 p-2 rounded'>Load Project</button>


          <input
            ref={fileInputRef}
            type='file'
            accept='.json'
            onChange={loadProject}
            className='hidden'
          />


        </div>


        <div className='flex justify-center items-start'>
          <div ref={previewRef} className='w-[680px] bg-white border rounded-lg overflow-hidden shadow-sm text-left'>
            <div className='p-4 flex gap-3'>
              {logoUrl ? (
                <img src={logoUrl} alt='' className='w-10 h-10 rounded-full object-cover' />
              ) : (
                <div className='w-10 h-10 rounded-full bg-blue-600' />
              )}


              <div className='flex-1'>
                <div contentEditable suppressContentEditableWarning onBlur={(e) => setPageName(e.currentTarget.textContent)} className='font-semibold text-[14px]'>
                  {pageName}
                </div>
                <div className='text-xs text-slate-500'>Sponsored · 🌐</div>
              </div>
            </div>


            <div className='px-4 pb-3'>
              <div contentEditable suppressContentEditableWarning onBlur={(e) => setPrimaryText(e.currentTarget.textContent)} className='text-[15px] leading-5'>
                {primaryText}
              </div>
            </div>

            {mediaType === 'video' && mediaUrl ? (
              <video controls className='w-full bg-black'><source src={mediaUrl} /></video>
            ) : imageItems.length > 1 ? (
              <div className='bg-[#f0f2f5] p-3'>
                <div
                  role='region'
                  aria-label='Image carousel preview'
                  className='flex snap-x snap-mandatory gap-3 overflow-x-auto'
                >
                  {imageItems.map((item, index) => (
                    <div
                      key={`${item.name}-${index}`}
                      className='w-[250px] shrink-0 snap-start overflow-hidden rounded-lg border bg-white'
                    >
                      <img src={item.url} alt={item.name} className='aspect-square w-full object-cover' />
                      <div className='border-t bg-[#f7f8fa] p-3'>
                        <div className='text-[11px] uppercase text-slate-500'>{websiteUrl}</div>
                        <div className='font-semibold text-[17px]'>{previewHeadline}</div>
                        <div className='text-sm text-slate-600'>{previewDescription}</div>
                        <button className='mt-3 rounded bg-[#e4e6eb] px-4 py-2 font-semibold'>{cta}</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : mediaUrl ? (
              <img src={mediaUrl} alt='' className='w-full object-cover' />
            ) : (
              <div className='aspect-[4/5] bg-slate-200 flex items-center justify-center'>Upload creative</div>
            )}


            {imageItems.length <= 1 && (
            <div className='bg-[#f7f8fa] border-t px-4 py-3 flex justify-between items-center'>
              <div>
                <div
  contentEditable
  suppressContentEditableWarning
  onBlur={(e) => setWebsiteUrl(e.currentTarget.textContent)}
  className='text-[11px] uppercase text-slate-500'
>
  {websiteUrl}
</div>

                <div
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    if (e.currentTarget.textContent !== previewHeadline) {
                      setHeadline(e.currentTarget.textContent);
                    }
                  }}
                  className='font-semibold text-[17px]'
                >
                  {previewHeadline}
                </div>
                <div
                  contentEditable
                  suppressContentEditableWarning
                  onBlur={(e) => {
                    if (e.currentTarget.textContent !== previewDescription) {
                      setDescription(e.currentTarget.textContent);
                    }
                  }}
                  className='text-sm text-slate-600'
                >
                  {previewDescription}
                </div>
              </div>
              <button className='bg-[#e4e6eb] px-4 py-2 rounded font-semibold'>{cta}</button>
            </div>
            )}


            <div className='grid grid-cols-4 border-t text-center text-slate-600 text-sm'>
              <div className='py-3'>Like</div>
              <div className='py-3'>Comment</div>
              <div className='py-3'>Share</div>
              <div className='py-3'>Send</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}


