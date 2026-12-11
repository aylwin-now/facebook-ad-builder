
import React, { useState, useRef } from 'react';
import { toPng } from 'html-to-image';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';

export default function FacebookAdPreviewBuilder() {
  const previewRef = useRef(null);
  const overlayRef = useRef(null);
  const fileInputRef = useRef(null);
  const nativeApp = isTauri();
  const [pageName, setPageName] = useState('Elementary Educators');
  const [primaryText, setPrimaryText] = useState('Help students thrive with evidence-based classroom resources and professional learning opportunities.');
  const [headline, setHeadline] = useState('Support Every Learner');
  const [description, setDescription] = useState('Explore resources today.');
  const [cta] = useState('Learn More');
  const [mediaUrl, setMediaUrl] = useState(null);
  const [mediaType, setMediaType] = useState(null);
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
    };
    reader.readAsText(file);
  };


  const uploadMedia = (e, setFn, typeSetter) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setFn(url);
    if (typeSetter) setMediaType(file.type.startsWith('video/') ? 'video' : 'image');
  };

  const countStyle = (count, rec, max) =>
    count > max ? 'text-red-600' : count > rec ? 'text-amber-600' : 'text-green-600';

  const chooseExportVideo = async () => {
    setExportError('');
    setExportStatus('');

    try {
      const selectedPath = await open({
        multiple: false,
        filters: [{
          name: 'Video',
          extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm'],
        }],
      });

      if (typeof selectedPath !== 'string') return;

      setNativeVideoPath(selectedPath);
      setVideoInfo(null);
      const metadata = await invoke('probe_video', { inputPath: selectedPath });
      setVideoInfo(metadata);
      setExportStatus(`Video ready · ${metadata.width} × ${metadata.height} · ${metadata.duration.toFixed(1)} seconds`);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
    }
  };

  const exportVideo = async () => {
    if (!nativeVideoPath || !videoInfo || !overlayRef.current) {
      setExportError('Choose a video before exporting.');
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

      const overlayDataUrl = await toPng(overlayRef.current, {
        width: videoInfo.width,
        height: videoInfo.height,
        pixelRatio: 1,
        cacheBust: true,
      });
      await invoke('export_video', {
        inputPath: nativeVideoPath,
        outputPath,
        overlayDataUrl,
      });
      setExportStatus('MP4 exported successfully.');
    } catch (error) {
      setExportError(error instanceof Error ? error.message : String(error));
      setExportStatus('');
    } finally {
      setIsExporting(false);
    }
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
    accept="image/*"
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


<label className="text-sm font-medium block">Primary Text</label>
<textarea
  className="w-full border p-2 rounded min-h-[120px]"
  value={primaryText}
  onChange={(e) => setPrimaryText(e.target.value)}
  placeholder="Primary Text"
/>

<label className="text-sm font-medium block">Headline</label>
<input
  className="w-full border p-2 rounded"
  value={headline}
  onChange={(e) => setHeadline(e.target.value)}
  placeholder="Headline"
/>

<label className="text-sm font-medium block">Description</label>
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

          
<label className="block">
  <span className="text-sm font-medium block mb-2">
    Creative (Image or Video)
  </span>
 
  <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-blue-500 hover:bg-blue-50 cursor-pointer transition-all">
    <div className="text-3xl mb-2">📷</div>
 
    <div className="font-medium text-slate-700">
      Upload Creative
    </div>
 
    <div className="text-sm text-slate-500 mt-1">
      JPG, PNG, GIF or MP4
    </div>
 
    <div className="text-xs text-slate-400 mt-2">
      Click to browse
    </div>
  </div>
 
  <input
    type="file"
    accept="image/*,video/*"
    onChange={(e) => uploadMedia(e, setMediaUrl, true)}
    className="hidden"
  />
</label>

  {nativeApp && (
    <div className="border rounded-xl p-3 space-y-3">
      <div>
        <div className="font-medium">MP4 video export</div>
        <div className="text-xs text-slate-500">
          Add the ad details as an overlay for the full video.
        </div>
      </div>
      <button
        type="button"
        onClick={chooseExportVideo}
        className="w-full bg-slate-100 p-2 rounded text-sm"
      >
        Choose video for export
      </button>
      {videoInfo && (
        <button
          type="button"
          onClick={exportVideo}
          disabled={isExporting}
          className="w-full bg-blue-600 text-white p-2 rounded disabled:opacity-60"
        >
          {isExporting ? 'Rendering…' : 'Export MP4'}
        </button>
      )}
      {exportStatus && <p role="status" className="text-xs text-slate-600">{exportStatus}</p>}
      {exportError && <p role="alert" className="text-xs text-red-600">{exportError}</p>}
    </div>
  )}

          <button onClick={saveProject} className='w-full bg-slate-700 text-white p-2 rounded'>Save Project</button>


          <button onClick={() => fileInputRef.current?.click()} className='w-full bg-slate-200 p-2 rounded'>Load Project</button>


          <input
            ref={fileInputRef}
            type='file'
            accept='.json'
            onChange={loadProject}
            className='hidden'
          />


          <div className='border-t pt-3 text-sm space-y-1'>
            <div className={countStyle(primaryText.length,125,250)}>
              Primary Text: {primaryText.length} / 125
            </div>
            <div className={countStyle(headline.length,40,60)}>
              Headline: {headline.length} / 40
            </div>
            <div className={countStyle(description.length,30,50)}>
              Description: {description.length} / 30
            </div>
          </div>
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

            {mediaUrl ? (
              mediaType === 'video' ? (
                <video controls className='w-full bg-black'><source src={mediaUrl} /></video>
              ) : (
                <img src={mediaUrl} alt='' className='w-full object-cover' />
              )
            ) : (
              <div className='aspect-[4/5] bg-slate-200 flex items-center justify-center'>Upload creative</div>
            )}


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

                <div contentEditable suppressContentEditableWarning onBlur={(e) => setHeadline(e.currentTarget.textContent)} className='font-semibold text-[17px]'>
                  {headline}
                </div>
                <div contentEditable suppressContentEditableWarning onBlur={(e) => setDescription(e.currentTarget.textContent)} className='text-sm text-slate-600'>
                  {description}
                </div>
              </div>
              <button className='bg-[#e4e6eb] px-4 py-2 rounded font-semibold'>{cta}</button>
            </div>


            <div className='grid grid-cols-4 border-t text-center text-slate-600 text-sm'>
              <div className='py-3'>Like</div>
              <div className='py-3'>Comment</div>
              <div className='py-3'>Share</div>
              <div className='py-3'>Send</div>
            </div>
          </div>
        </div>
      </div>
      {videoInfo && (
        <div
          ref={overlayRef}
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-100000px',
            top: 0,
            width: videoInfo.width,
            height: videoInfo.height,
            overflow: 'hidden',
            background: 'transparent',
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: '6%',
              bottom: '6%',
              width: '88%',
              boxSizing: 'border-box',
              display: 'flex',
              alignItems: 'center',
              gap: videoInfo.width * 0.022,
              padding: videoInfo.width * 0.03,
              borderRadius: videoInfo.width * 0.025,
              background: 'rgba(255,255,255,0.95)',
              color: '#172033',
              fontFamily: 'Arial, sans-serif',
              boxShadow: '0 8px 32px rgba(0,0,0,0.22)',
            }}
          >
            {logoUrl ? (
              <img
                src={logoUrl}
                alt=""
                style={{
                  width: videoInfo.width * 0.075,
                  height: videoInfo.width * 0.075,
                  borderRadius: '50%',
                  objectFit: 'cover',
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: videoInfo.width * 0.075,
                  height: videoInfo.width * 0.075,
                  borderRadius: '50%',
                  background: '#2563eb',
                  flexShrink: 0,
                }}
              />
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{
                fontSize: videoInfo.width * 0.019,
                fontWeight: 700,
                marginBottom: videoInfo.width * 0.006,
              }}>
                {pageName}
              </div>
              <div style={{
                fontSize: videoInfo.width * 0.027,
                lineHeight: 1.2,
                marginBottom: videoInfo.width * 0.012,
              }}>
                {primaryText}
              </div>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: videoInfo.width * 0.02,
              }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{
                    fontSize: videoInfo.width * 0.025,
                    fontWeight: 700,
                  }}>
                    {headline}
                  </div>
                  <div style={{
                    fontSize: videoInfo.width * 0.017,
                    color: '#475569',
                  }}>
                    {websiteUrl}
                  </div>
                </div>
                <div style={{
                  flexShrink: 0,
                  padding: `${videoInfo.width * 0.012}px ${videoInfo.width * 0.02}px`,
                  borderRadius: videoInfo.width * 0.012,
                  background: '#e4e6eb',
                  fontSize: videoInfo.width * 0.018,
                  fontWeight: 700,
                }}>
                  {cta}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


