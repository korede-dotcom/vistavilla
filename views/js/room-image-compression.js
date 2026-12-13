(function () {
    'use strict';

    const maxDimension = 1600;
    const quality = 0.78;
    const outputTypes = {
        'image/jpeg': 'image/jpeg',
        'image/png': 'image/webp',
        'image/webp': 'image/webp'
    };

    window.compressRoomImage = async function (file) {
        const outputType = outputTypes[file.type];
        if (!outputType) return file;

        const url = URL.createObjectURL(file);
        try {
            // Canvas would flatten an animated WebP to a single frame.
            if (file.type === 'image/webp') {
                const header = new Uint8Array(await file.slice(0, 21).arrayBuffer());
                if (String.fromCharCode(...header.slice(12, 16)) === 'VP8X' && (header[20] & 2)) return file;
            }
            const image = new Image();
            image.src = url;
            await image.decode();

            const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);

            const blob = await new Promise(resolve => canvas.toBlob(resolve, outputType, quality));
            if (!blob || blob.type !== outputType || blob.size >= file.size) return file;

            const extension = outputType === 'image/webp' ? '.webp' : '.jpg';
            const name = file.name.replace(/\.[^.]+$/, '') + extension;
            return new File([blob], name, { type: blob.type, lastModified: file.lastModified });
        } catch {
            return file;
        } finally {
            URL.revokeObjectURL(url);
        }
    };
})();
