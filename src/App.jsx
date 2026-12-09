
import React, { useState, useRef } from 'react';
import { toPng } from 'html-to-image';

export default function FacebookAdPreviewBuilder() {
  const previewRef = useRef(null);
  const fileInputRef = useRef(null);
  const [pageName, setPageName] = useState('Elementary Educators');
  const [primaryText, setPrimaryText] = useState('Help students thrive with evidence-based classroom resources and professional learning opportunities.');
  const [headline, setHeadline] = useState('Support Every Learner');
  const [description, setDescription] = useState('Explore resources today.');
  const [cta] = useState('Learn More');
  const [mediaUrl, setMediaUrl] = useState(null);
  const [mediaType, setMediaType] = useState(null);
  const [logoUrl, setLogoUrl] = useState(null);  
  const [websiteUrl, setWebsiteUrl] = useState('yourwebsite.com');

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
    </div>
  );
}


