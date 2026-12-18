
import React, { useEffect, useState, useRef } from 'react';
import html2canvas from 'html2canvas-pro';
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import defaultLogoUrl from './assets/etfo-logo-avatar.png';

const mediaTypeFromName = (name) => {
  const extension = name.split('.').pop()?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg' || extension === 'png') return 'image';
  if (extension === 'mp4' || extension === 'mov') return 'video';
  return null;
};

const ctaOptions = ['Sign up', 'Contact us', 'Get updates', 'Subscribe', 'Watch more', 'Learn more'];
const carouselVideoFrameCount = 90;
const maxNativePngDataUrlLength = Math.ceil((32 * 1024 * 1024) / 3) * 4 + 'data:image/png;base64,'.length;
const maxCarouselFrameDataUrlLength = Math.ceil((4 * 1024 * 1024) / 3) * 4 + 'data:image/jpeg;base64,'.length;
const maxCarouselFramePayloadLength = 64 * 1024 * 1024;
const imageDecodeTimeoutMs = 15000;
const pngRenderTimeoutMs = 60000;

const decodeImage = async (image) => {
  let timeoutId;
  try {
    await Promise.race([
      image.decode(),
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error('An image took too long to load. Try re-uploading it.')),
          imageDecodeTimeoutMs,
        );
      }),
    ]);
  } finally {
    window.clearTimeout(timeoutId);
  }
};

const canvasHasPixelVariation = (canvas) => {
  const context = canvas.getContext('2d');
  if (!context || canvas.width === 0 || canvas.height === 0) return false;

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const firstPixel = pixels.slice(0, 4);
  for (let index = 4; index < pixels.length; index += 4) {
    if (
      Math.abs(pixels[index] - firstPixel[0]) > 8
      || Math.abs(pixels[index + 1] - firstPixel[1]) > 8
      || Math.abs(pixels[index + 2] - firstPixel[2]) > 8
      || Math.abs(pixels[index + 3] - firstPixel[3]) > 8
    ) {
      return true;
    }
  }
  return false;
};

const renderCanvas = async (element, options = {}) => {
  const bounds = element.getBoundingClientRect();
  const width = options.width ?? bounds.width;
  const height = options.height ?? bounds.height;
  if (width <= 0 || height <= 0) {
    throw new Error('Could not determine the ad preview size for export.');
  }

  let timeoutId;
  try {
    const canvas = await Promise.race([
      html2canvas(element, {
        width,
        height,
        scale: options.pixelRatio ?? 1,
        backgroundColor: options.backgroundColor ?? '#ffffff',
        logging: false,
      }),
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(
          () => reject(new Error('Preview rendering took too long. Try a smaller creative and export again.')),
          pngRenderTimeoutMs,
        );
      }),
    ]);
    if (!canvasHasPixelVariation(canvas)) {
      throw new Error('The ad preview rendered blank. Try exporting again.');
    }
    return canvas;
  } finally {
    window.clearTimeout(timeoutId);
  }
};

const renderPng = async (element, options) =>
  (await renderCanvas(element, options)).toDataURL('image/png');

const renderStaticPng = async (element) =>
  (await renderCanvas(element, {
    pixelRatio: 2,
    backgroundColor: '#ffffff',
  })).toDataURL('image/png');

const overlayPreviewLogo = async (pngDataUrl, preview) => {
  const logo = preview.querySelector('[data-preview-logo]');
  if (!logo) return pngDataUrl;

  const exportedImage = new Image();
  exportedImage.src = pngDataUrl;
  await decodeImage(exportedImage);

  const canvas = document.createElement('canvas');
  canvas.width = exportedImage.naturalWidth;
  canvas.height = exportedImage.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not prepare the exported image.');
  context.drawImage(exportedImage, 0, 0);

  const previewBounds = preview.getBoundingClientRect();
  const logoBounds = logo.getBoundingClientRect();
  if (previewBounds.width <= 0 || previewBounds.height <= 0) {
    throw new Error('Could not determine the ad preview size for export.');
  }
  const scaleX = canvas.width / previewBounds.width;
  const scaleY = canvas.height / previewBounds.height;
  const x = (logoBounds.left - previewBounds.left) * scaleX;
  const y = (logoBounds.top - previewBounds.top) * scaleY;
  const width = logoBounds.width * scaleX;
  const height = logoBounds.height * scaleY;
  const sourceWidth = logo.naturalWidth || logo.width;
  const sourceHeight = logo.naturalHeight || logo.height;
  if (width <= 0 || height <= 0 || sourceWidth <= 0 || sourceHeight <= 0) {
    throw new Error('Could not determine the logo area for export.');
  }

  const coverScale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * coverScale;
  const drawHeight = sourceHeight * coverScale;
  context.save();
  context.beginPath();
  context.arc(x + width / 2, y + height / 2, Math.min(width, height) / 2, 0, Math.PI * 2);
  context.clip();
  context.fillStyle = '#ffffff';
  context.fillRect(x, y, width, height);
  context.drawImage(
    logo,
    x + (width - drawWidth) / 2,
    y + (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
  context.restore();

  return canvas.toDataURL('image/png');
};

export default function FacebookAdPreviewBuilder() {
  const previewRef = useRef(null);
  const fileInputRef = useRef(null);
  const creativeInputRef = useRef(null);
  const objectUrlsRef = useRef(new Set());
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
  const [logoUrl, setLogoUrl] = useState(defaultLogoUrl);
  const [websiteUrl, setWebsiteUrl] = useState('yourwebsite.com');
  const [nativeVideoPath, setNativeVideoPath] = useState(null);
  const [videoInfo, setVideoInfo] = useState(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');
  const [exportError, setExportError] = useState('');

  const createObjectUrl = (blob) => {
    const url = URL.createObjectURL(blob);
    objectUrlsRef.current.add(url);
    return url;
  };

  useEffect(() => {
    const activeUrls = new Set(
      [mediaUrl, logoUrl, ...imageItems.map(({ url }) => url)]
        .filter((url) => typeof url === 'string' && url.startsWith('blob:')),
    );
    for (const url of objectUrlsRef.current) {
      if (!activeUrls.has(url)) {
        URL.revokeObjectURL(url);
        objectUrlsRef.current.delete(url);
      }
    }
  }, [mediaUrl, logoUrl, imageItems]);

  useEffect(() => () => {
    for (const url of objectUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    objectUrlsRef.current.clear();
  }, []);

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
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };


  const loadProject = (e) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    setExportError('');
    setExportStatus('');
    const reader = new FileReader();
    reader.onload = () => {
      try {
        if (typeof reader.result !== 'string') {
          throw new Error('The selected file did not contain text.');
        }
        const data = JSON.parse(reader.result);
        if (data === null || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('The project must be a JSON object.');
        }
        for (const field of ['pageName', 'primaryText', 'headline', 'description', 'websiteUrl', 'cta']) {
          if (data[field] != null && typeof data[field] !== 'string') {
            throw new Error(`The project field "${field}" must be text.`);
          }
        }

        setPageName(data.pageName || '');
        setPrimaryText(data.primaryText || '');
        setHeadline(data.headline || '');
        setDescription(data.description || '');
        setWebsiteUrl(data.websiteUrl || '');
        setCta(ctaOptions.includes(data.cta) ? data.cta : 'Learn more');
      } catch (error) {
        setExportError(error instanceof Error ? `Could not load project: ${error.message}` : 'Could not load project.');
      }
    };
    reader.onerror = () => setExportError('Could not read the selected project file.');
    reader.onabort = () => setExportError('Reading the selected project file was cancelled.');
    reader.readAsText(file);
  };


  const uploadMedia = (e, setFn) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = createObjectUrl(file);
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
      const imageDataUrls = selectedFile.type === 'image'
        ? await Promise.all(selectedFiles.map(({ path }) => invoke('read_image_data', { inputPath: path })))
        : [];
      setMediaUrl(selectedFile.type === 'image' ? imageDataUrls[0] : convertFileSrc(selectedFile.path));
      setMediaType(selectedFile.type);
      setMediaName(selectedFiles.length > 1 ? `${selectedFiles.length} images selected` : selectedFile.name);
      setImageItems(
        selectedFile.type === 'image'
          ? selectedFiles.map(({ path, name }, index) => ({ url: imageDataUrls[index], name, path }))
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
            ? `${selectedFiles.length} images ready for a carousel.`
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
      ? selectedFiles.map(({ file }) => ({ url: createObjectUrl(file), name: file.name }))
      : [];
    setMediaUrl(urls[0]?.url || createObjectUrl(selectedFile.file));
    setMediaType(selectedFile.type);
    setMediaName(selectedFiles.length > 1 ? `${selectedFiles.length} images selected` : selectedFile.file.name);
    setImageItems(urls);
    setNativeVideoPath(null);
    setVideoInfo(null);
    setExportError('');
    setExportStatus(
      selectedFile.type === 'image'
        ? selectedFiles.length > 1
          ? `${selectedFiles.length} images ready for a carousel.`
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
      await waitForPreviewImages(preview);
      const previewBounds = preview.getBoundingClientRect();
      const creativeBounds = videoElement.getBoundingClientRect();
      if (creativeBounds.width <= 0 || creativeBounds.height <= 0) {
        throw new Error('Could not determine the video area in the ad preview.');
      }
      const videoPlaceholder = document.createElement('div');
      videoPlaceholder.className = videoElement.className;
      videoPlaceholder.style.display = 'block';
      videoPlaceholder.style.width = `${creativeBounds.width}px`;
      videoPlaceholder.style.height = `${creativeBounds.height}px`;
      videoElement.replaceWith(videoPlaceholder);
      let renderedLayout;
      try {
        renderedLayout = await renderPng(preview, {
          pixelRatio: 2,
          backgroundColor: '#ffffff',
        });
      } finally {
        videoPlaceholder.replaceWith(videoElement);
      }
      const capturedLayout = await overlayPreviewLogo(renderedLayout, preview);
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
      if (overlayDataUrl.length > maxNativePngDataUrlLength) {
        throw new Error('The video overlay exceeds the export size limit. Try a smaller preview.');
      }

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

  const exportCarouselVideo = async () => {
    if (!nativeApp || imageItems.length < 2 || !previewRef.current) {
      setExportError('Choose at least two images in the Mac app to export a carousel video.');
      return;
    }

    setIsExporting(true);
    setExportError('');
    setExportStatus('Preparing carousel video…');

    try {
      const outputPath = await save({
        defaultPath: 'facebook-ad-carousel.mp4',
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
      });
      if (!outputPath) {
        setExportStatus('');
        return;
      }
      if (!outputPath.toLowerCase().endsWith('.mp4')) {
        throw new Error('Choose an output filename ending in .mp4.');
      }

      const imageDataUrls = await invoke('read_carousel_images', {
        imagePaths: imageItems.map((item) => item.path),
      });
      if (imageDataUrls.length !== imageItems.length) {
        throw new Error('Could not prepare all carousel images for video export.');
      }

      const exportContainer = document.createElement('div');
      exportContainer.style.position = 'fixed';
      exportContainer.style.left = '-10000px';
      exportContainer.style.top = '0';
      const exportPreview = previewRef.current.cloneNode(true);
      exportContainer.appendChild(exportPreview);
      document.body.appendChild(exportContainer);

      try {
        const viewport = exportPreview.querySelector('[data-carousel-viewport]');
        const track = exportPreview.querySelector('[data-carousel-track]');
        if (!viewport || !track) {
          throw new Error('Could not find the carousel in the ad preview.');
        }
        viewport.scrollLeft = 0;

        const carouselImages = Array.from(exportPreview.querySelectorAll('[data-carousel-track] img'));
        if (carouselImages.length !== imageDataUrls.length) {
          throw new Error('The carousel images do not match the selected files.');
        }
        carouselImages.forEach((image, index) => {
          image.removeAttribute('srcset');
          image.src = imageDataUrls[index];
        });
        const previewImages = Array.from(exportPreview.querySelectorAll('img'));
        await Promise.all(previewImages.map(decodeImage));
        if (document.fonts) await document.fonts.ready;

        const rasterizeImage = (image) => {
          const width = image.clientWidth;
          const height = image.clientHeight;
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          if (
            !context
            || width < 1
            || height < 1
            || image.naturalWidth < 1
            || image.naturalHeight < 1
          ) {
            throw new Error('Could not prepare a carousel image for video export.');
          }

          canvas.width = width;
          canvas.height = height;
          canvas.className = image.className;
          canvas.style.width = `${width}px`;
          canvas.style.height = `${height}px`;
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', image.alt);
          if (image.hasAttribute('data-preview-logo')) {
            canvas.setAttribute('data-preview-logo', '');
          }

          const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
          const sourceWidth = width / scale;
          const sourceHeight = height / scale;
          const sourceX = (image.naturalWidth - sourceWidth) / 2;
          const sourceY = (image.naturalHeight - sourceHeight) / 2;
          context.drawImage(
            image,
            sourceX,
            sourceY,
            sourceWidth,
            sourceHeight,
            0,
            0,
            width,
            height,
          );
          return canvas;
        };

        const carouselCanvases = new Map(
          carouselImages.map((image) => [image, rasterizeImage(image)]),
        );
        previewImages.forEach((image) => {
          image.replaceWith(carouselCanvases.get(image) || rasterizeImage(image));
        });

        const previewBounds = exportPreview.getBoundingClientRect();
        const viewportBounds = viewport.getBoundingClientRect();
        const trackBounds = track.getBoundingClientRect();
        const viewportWidth = viewport.clientWidth;
        const viewportHeight = viewport.clientHeight;
        const trackWidth = Math.round(trackBounds.width);
        const trackHeight = Math.round(trackBounds.height);
        const cards = Array.from(track.children).map((card) => {
          const cardBounds = card.getBoundingClientRect();
          const imageCanvas = card.querySelector('canvas');
          if (!imageCanvas) {
            throw new Error('Could not prepare a carousel card for video export.');
          }
          const imageBounds = imageCanvas.getBoundingClientRect();
          return {
            x: cardBounds.left - trackBounds.left,
            y: cardBounds.top - trackBounds.top,
            imageX: imageBounds.left - cardBounds.left,
            imageY: imageBounds.top - cardBounds.top,
            imageWidth: imageBounds.width,
            imageHeight: imageBounds.height,
            imageCanvas,
          };
        });

        const maxOffset = trackWidth - viewportWidth;
        if (maxOffset <= 0) {
          throw new Error('The carousel does not extend beyond the preview width.');
        }

        const stripPlaceholder = document.createElement('div');
        stripPlaceholder.style.width = `${trackWidth}px`;
        stripPlaceholder.style.height = `${trackHeight}px`;
        stripPlaceholder.style.backgroundColor = '#ffffff';
        cards.forEach((card) => {
          const placeholder = document.createElement('div');
          placeholder.className = card.imageCanvas.className;
          placeholder.style.width = `${card.imageWidth}px`;
          placeholder.style.height = `${card.imageHeight}px`;
          placeholder.style.backgroundColor = '#ffffff';
          card.imageCanvas.replaceWith(placeholder);
        });

        await new Promise((resolve) => window.requestAnimationFrame(
          () => window.requestAnimationFrame(resolve),
        ));
        const trackDataUrl = await renderPng(track, {
          width: trackWidth,
          height: trackHeight,
          pixelRatio: 1,
          backgroundColor: '#f0f2f5',
        });
        const trackImage = new Image();
        trackImage.src = trackDataUrl;
        await decodeImage(trackImage);

        track.remove();
        viewport.style.overflow = 'hidden';
        viewport.appendChild(stripPlaceholder);
        const shellDataUrl = await overlayPreviewLogo(await renderPng(exportPreview, {
          pixelRatio: 1,
          backgroundColor: '#ffffff',
        }), exportPreview);
        const shellImage = new Image();
        shellImage.src = shellDataUrl;
        await decodeImage(shellImage);

        const frameCanvas = document.createElement('canvas');
        frameCanvas.width = Math.round(previewBounds.width);
        frameCanvas.height = Math.round(previewBounds.height);
        const context = frameCanvas.getContext('2d');
        if (!context) {
          throw new Error('Could not prepare the carousel video frames.');
        }
        const viewportX = viewportBounds.left - previewBounds.left;
        const viewportY = viewportBounds.top - previewBounds.top;
        const trackX = trackBounds.left - viewportBounds.left;
        const trackY = trackBounds.top - viewportBounds.top;

        const frameDataUrls = [];
        let framePayloadLength = 0;
        for (let frame = 0; frame < carouselVideoFrameCount; frame += 1) {
          const progress = frame / (carouselVideoFrameCount - 1);
          const offset = maxOffset * progress;
          context.drawImage(shellImage, 0, 0, frameCanvas.width, frameCanvas.height);
          context.save();
          context.beginPath();
          context.rect(viewportX, viewportY, viewportWidth, viewportHeight);
          context.clip();
          const renderedTrackX = viewportX + trackX - offset;
          const renderedTrackY = viewportY + trackY;
          context.drawImage(trackImage, renderedTrackX, renderedTrackY, trackWidth, trackHeight);

          cards.forEach((card) => {
            const imageX = renderedTrackX + card.x + card.imageX;
            const imageY = renderedTrackY + card.y + card.imageY;
            const radius = Math.min(8, card.imageWidth / 2, card.imageHeight / 2);
            context.save();
            context.beginPath();
            context.moveTo(imageX + radius, imageY);
            context.lineTo(imageX + card.imageWidth - radius, imageY);
            context.quadraticCurveTo(
              imageX + card.imageWidth,
              imageY,
              imageX + card.imageWidth,
              imageY + radius,
            );
            context.lineTo(imageX + card.imageWidth, imageY + card.imageHeight);
            context.lineTo(imageX, imageY + card.imageHeight);
            context.lineTo(imageX, imageY + radius);
            context.quadraticCurveTo(imageX, imageY, imageX + radius, imageY);
            context.closePath();
            context.clip();
            context.drawImage(
              card.imageCanvas,
              imageX,
              imageY,
              card.imageWidth,
              card.imageHeight,
            );
            context.restore();
          });
          context.restore();
          const frameDataUrl = frameCanvas.toDataURL('image/jpeg', 0.9);
          if (frameDataUrl.length > maxCarouselFrameDataUrlLength) {
            throw new Error('A carousel frame exceeds the export size limit. Try a smaller preview.');
          }
          framePayloadLength += frameDataUrl.length;
          if (framePayloadLength > maxCarouselFramePayloadLength) {
            throw new Error('The carousel video exceeds the export size limit. Try a smaller preview.');
          }
          frameDataUrls.push(frameDataUrl);
          if ((frame + 1) % 10 === 0) {
            setExportStatus(`Rendering carousel video… ${frame + 1}/${carouselVideoFrameCount}`);
          }
        }

        await invoke('export_carousel_video', { outputPath, frameDataUrls });
      } finally {
        exportContainer.remove();
      }

      setExportStatus('Carousel MP4 exported successfully.');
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

      const preview = previewRef.current;
      await waitForPreviewVideo(preview);
      await waitForPreviewImages(preview);
      const pngDataUrl = await overlayPreviewLogo(await renderStaticPng(preview), preview);

      if (nativeApp) {
        if (pngDataUrl.length > maxNativePngDataUrlLength) {
          throw new Error('The PNG export exceeds the size limit. Try a smaller preview.');
        }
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
    if (mediaType === 'image') {
      if (imageItems.length > 1) {
        if (!nativeApp) {
          setExportError('Carousel MP4 export is available in the Mac app.');
          return;
        }
        return exportCarouselVideo();
      }
      return exportPreviewPng();
    }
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

  const waitForPreviewImages = async (preview) => {
    await Promise.all(
      Array.from(preview.querySelectorAll('img'), async (image) => {
        await decodeImage(image);
        if (!image.naturalWidth || !image.naturalHeight) {
          throw new Error('The image has no drawable pixels.');
        }
        if (image.src.startsWith('data:image/')) return;

        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Could not prepare an image for export.');
        try {
          context.drawImage(image, 0, 0);
          image.src = canvas.toDataURL('image/png');
        } catch (error) {
          if (error instanceof DOMException && error.name === 'SecurityError') {
            throw new Error('Could not read the image for export. Re-upload it as a PNG or JPEG.');
          }
          throw new Error('Could not rasterize the image for export. Try a smaller PNG or JPEG.');
        }
        await decodeImage(image);
      }),
    );
    if (document.fonts) await document.fonts.ready;
    await new Promise((resolve) => window.requestAnimationFrame(
      () => window.requestAnimationFrame(resolve),
    ));
  };


  return (
    <div className='min-h-screen bg-[#f0f2f5] p-6'>
      <div className='grid lg:grid-cols-[320px_1fr] gap-6 max-w-[1200px] mx-auto items-start'>


        <div className='bg-white rounded-xl p-4 border space-y-2 h-fit'>
          <h2 className='text-xl font-bold'>Meta Ad Preview Builder</h2>


<label className="block">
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
      <div className="font-bold text-left">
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
    disabled={isExporting}
  />
</label>

          <input
            className='w-full border p-2 rounded'
            value={pageName}
            onChange={(e) => setPageName(e.target.value)}
            placeholder='Page Name'
            disabled={isExporting}
          />


<div className="flex items-center justify-between">
  <label className="text-sm font-bold text-left">Primary Text</label>
  <span className={`text-xs ${countStyle(primaryText.length,125,250)}`}>{primaryText.length} / 125</span>
</div>
<textarea
  className="w-full border p-2 rounded min-h-[120px]"
  value={primaryText}
  onChange={(e) => setPrimaryText(e.target.value)}
  placeholder="Primary Text"
  disabled={isExporting}
/>

<div className="flex items-center justify-between">
  <label className="text-sm font-bold text-left">Headline</label>
  <span className={`text-xs ${countStyle(headline.length,40,60)}`}>{headline.length} / 40</span>
</div>
<input
  className="w-full border p-2 rounded"
  value={headline}
  onChange={(e) => setHeadline(e.target.value)}
  placeholder="Headline"
  disabled={isExporting}
/>

<div className="flex items-center justify-between">
  <label className="text-sm font-bold text-left">Description</label>
  <span className={`text-xs ${countStyle(description.length,30,50)}`}>{description.length} / 30</span>
</div>
<input
  className="w-full border p-2 rounded"
  value={description}
  onChange={(e) => setDescription(e.target.value)}
  placeholder="Description"
  disabled={isExporting}
/>

<label className="text-sm font-bold text-left block">Website URL</label>
<input
  className="w-full border p-2 rounded"
  value={websiteUrl}
  onChange={(e) => setWebsiteUrl(e.target.value)}
  placeholder="Website URL"
  disabled={isExporting}
/>

<label className="text-sm font-bold text-left block">CTA Button Label</label>
<select
  className="w-full border p-2 rounded"
  value={cta}
  onChange={(e) => setCta(e.target.value)}
  disabled={isExporting}
>
  {ctaOptions.map((option) => (
    <option key={option} value={option}>{option}</option>
  ))}
</select>

          
<div className="block">
  <span className="text-sm font-bold text-left block mb-2">
    Creative (JPG, PNG, MP4, or MOV)
  </span>

  <button
    type="button"
    onClick={chooseCreative}
    disabled={isExporting}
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
    disabled={isExporting}
  />
</div>

          <div className="border rounded-xl p-3 space-y-3">
            <div>
              <div className="font-medium">Export ad</div>
              <div className="text-xs text-slate-500">
                {mediaType === 'video'
                  ? 'Render the video inside the full ad placement with copy, branding, and controls.'
                  : imageItems.length > 1
                    ? 'Create a 3-second MP4 that scrolls through the carousel cards.'
                  : 'Export the full Meta ad placement, including copy, logo, and UI.'}
              </div>
            </div>
            <button
              type="button"
              onClick={exportCreative}
              disabled={
                !mediaType
                || isExporting
                || (mediaType === 'video' && (!nativeApp || !videoInfo))
                || (imageItems.length > 1 && !nativeApp)
              }
              className="w-full bg-blue-600 text-white p-2 rounded disabled:opacity-60"
            >
              {isExporting
                ? 'Exporting…'
                : mediaType === 'video'
                  ? 'Export MP4'
                  : mediaType === 'image'
                    ? imageItems.length > 1
                      ? 'Export Carousel MP4'
                      : 'Export PNG'
                    : 'Choose a creative'}
            </button>
            {mediaType === 'video' && !nativeApp && (
              <p className="text-xs text-amber-700">MP4 export is available in the Mac app.</p>
            )}
            {imageItems.length > 1 && !nativeApp && (
              <p className="text-xs text-amber-700">Carousel MP4 export is available in the Mac app.</p>
            )}
            {exportStatus && <p role="status" className="text-xs text-slate-600">{exportStatus}</p>}
            {exportError && <p role="alert" className="text-xs text-red-600">{exportError}</p>}
          </div>

          <button onClick={saveProject} className='w-full bg-slate-700 text-white p-2 rounded'>Save Project</button>


          <button onClick={() => fileInputRef.current?.click()} disabled={isExporting} className='w-full bg-slate-200 p-2 rounded disabled:opacity-60'>Load Project</button>


          <input
            ref={fileInputRef}
            type='file'
            accept='.json'
            onChange={loadProject}
            className='hidden'
            disabled={isExporting}
          />


        </div>


        <div className='flex justify-center items-start'>
          <div ref={previewRef} className='w-[680px] bg-white border rounded-lg overflow-hidden shadow-sm text-left'>
            <div className='p-4 flex gap-3'>
              {logoUrl ? (
                <img data-preview-logo src={logoUrl} alt='' className='w-10 h-10 rounded-full object-cover' />
              ) : (
                <div className='w-10 h-10 rounded-full bg-blue-600' />
              )}


              <div className='flex-1'>
                <div contentEditable={!isExporting} suppressContentEditableWarning onBlur={(e) => setPageName(e.currentTarget.textContent)} className='font-semibold text-[14px]'>
                  {pageName}
                </div>
                <div className='text-xs text-slate-500'>Sponsored · 🌐</div>
              </div>
            </div>


            <div className='px-4 pb-3'>
              <div contentEditable={!isExporting} suppressContentEditableWarning onBlur={(e) => setPrimaryText(e.currentTarget.textContent)} className='text-[15px] leading-5'>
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
                  data-carousel-viewport
                  className='overflow-x-auto snap-x snap-mandatory'
                >
                  <div data-carousel-track className='flex w-max gap-3'>
                    {imageItems.map((item, index) => (
                      <div
                        key={`${item.name}-${index}`}
                        className='w-[400px] shrink-0 snap-start overflow-hidden rounded-lg border bg-white'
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


