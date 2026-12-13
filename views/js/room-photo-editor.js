'use strict';
let photoSession = 0;
let roomPhotos = [];
let galleryRequest = 0;

function photoMessage(text, failed = false) {
  const message = document.getElementById('photoMessage');
  message.className = failed ? 'text-danger' : 'text-success';
  message.textContent = text;
}

function previewRoomPhotos(input) {
  const pending = document.getElementById('pendingRoomPhotos');
  for (const image of pending.children) URL.revokeObjectURL(image.src);
  pending.replaceChildren();
  photoMessage('');
  if (input.files.length > 10) return photoMessage('Choose up to 10 photos.', true);
  for (const file of input.files) {
    const image = document.createElement('img');
    image.alt = file.name;
    image.src = URL.createObjectURL(file);
    image.style.cssText = 'width:88px;height:72px;object-fit:cover;margin:4px;border-radius:6px';
    pending.append(image);
  }
  if (input.files.length) photoMessage('Selected photos are ready to upload and publish.');
}

function renderRoomPhotos(roomId) {
  const gallery = document.getElementById('imageGallery');
  gallery.replaceChildren();
  if (!roomPhotos.length) gallery.textContent = 'No images uploaded yet';
  for (const photo of roomPhotos) {
    const card = document.createElement('div');
    card.className = 'col-md-3 mb-3 text-center';
    const image = document.createElement('img');
    image.src = photo.url;
    image.alt = 'Room photo';
    image.className = 'card-img-top mb-2';
    image.style.cssText = 'height:150px;object-fit:cover';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-sm btn-danger';
    remove.textContent = 'Delete';
    remove.onclick = () => deleteRoomImage(photo._id, roomId);
    card.append(image, remove);
    gallery.append(card);
  }
}

async function roomPhotoRequest(roomId, options = {}) {
  const response = await fetch('/portal/room-images?room_id=' + encodeURIComponent(roomId),
    {cache:'no-store', ...options});
  const result = await window.portalResponseJSON(response);
  if (!response.ok || !result.status) throw Error(result.message || 'Unable to update room photos.');
  return result.data;
}

async function loadRoomImages(roomId) {
  const request = ++galleryRequest;
  const before = new Set(roomPhotos.map(photo => photo._id));
  try {
    const {images} = await roomPhotoRequest(roomId);
    if (request !== galleryRequest) return;
    // A slow list request may have started before an upload finished.
    const returned = new Set(images.map(photo => photo._id));
    const added = roomPhotos.filter(photo => !before.has(photo._id) && !returned.has(photo._id));
    roomPhotos = [...added, ...images];
    renderRoomPhotos(roomId);
  } catch (error) {
    if (request !== galleryRequest) return;
    if (roomPhotos.length) photoMessage(error.message, true);
    else document.getElementById('imageGallery').textContent = error.message;
  }
}

async function uploadRoomImages(button) {
  const session = photoSession;
  const roomId = document.getElementById('imageModalRoomId').value;
  const input = document.getElementById('roomImageInput');
  const files = Array.from(input.files);
  if (!files.length || files.length > 10) return photoMessage('Choose 1–10 photos.', true);
  if (files.some(file => file.size > 10485760)) return photoMessage('Each photo must be 10 MB or smaller.', true);
  button.disabled = input.disabled = true;
  photoMessage('Uploading photos…');
  try {
    const body = new FormData();
    for (const file of files) body.append('image', await window.compressRoomImage(file));
    const {images} = await roomPhotoRequest(roomId, {method:'POST', body});
    if (session !== photoSession) {
      if (document.getElementById('imageModalRoomId').value === roomId) await loadRoomImages(roomId);
      return;
    }
    if (!images?.length) throw Error('No saved photos were returned. Reopen this room to check the upload.');
    const ids = new Set(images.map(photo => photo._id));
    roomPhotos = [...images, ...roomPhotos.filter(photo => !ids.has(photo._id))];
    renderRoomPhotos(roomId);
    input.value = '';
    previewRoomPhotos(input);
    photoMessage(images.length === 1 ? '1 photo published.' : images.length + ' photos published.');
  } catch (error) {
    if (session === photoSession) photoMessage(error.message, true);
  } finally {
    button.disabled = input.disabled = false;
  }
}

async function deleteRoomImage(imageId, roomId) {
  if (!confirm('Delete this photo permanently from Cloudinary and the website, including any other room or category using it?')) return;
  const session = photoSession;
  try {
    await roomPhotoRequest(roomId, {method:'DELETE', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({image_id:imageId,room_id:roomId})});
    if (session !== photoSession) return;
    photoMessage('Photo deleted.');
    await loadRoomImages(roomId);
  } catch (error) {
    if (session === photoSession) photoMessage(error.message, true);
  }
}
