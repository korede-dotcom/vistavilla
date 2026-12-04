(function () {
    'use strict';

    const maxDimension = 1600;
    const quality = 0.82;
    const outputTypes = {
        'image/jpeg': 'image/jpeg',
        'image/png': 'image/webp'
    };

    window.compressRoomImage = async function (file) {
        // Leave other formats intact, including WebP files that may be animated.
        const outputType = outputTypes[file.type];
        if (!outputType) return file;

        const url = URL.createObjectURL(file);
        try {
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
