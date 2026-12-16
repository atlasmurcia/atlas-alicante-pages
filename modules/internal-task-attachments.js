(()=>{
 const form=document.getElementById('atlasTaskForm');
 const notes=document.getElementById('atlasTaskNotes');
 if(!form||!notes||window.atlasInternalTaskAttachments)return;
 const maxInputBytes=5*1024*1024,maxStoredBytes=2*1024*1024;
 let selectedDataUrl='',existingAttachment=null,removeExisting=false,disabled=false,message='',processing=Promise.resolve();
 const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const style=document.createElement('style');
 style.id='atlas-internal-task-attachments-style';
 style.textContent=[
  '.atlas-task-attachment{margin:0 0 12px}.atlas-task-attachment>strong{display:block;font-size:12px;margin-bottom:6px}',
  '.atlas-task-image-drop{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:76px;padding:12px 14px;border:2px dashed #9cb8c5;border-radius:12px;background:#f7fbfd;color:#36505b;cursor:pointer}',
  '.atlas-task-image-drop.dragging{border-color:#0b7fb0;background:#eaf7fc}.atlas-task-image-drop[hidden]{display:none!important}',
  '.atlas-task-image-copy{display:grid;gap:4px}.atlas-task-image-copy small{color:#64748b;font-weight:500}',
  '.atlas-task-image-preview{display:flex;align-items:center;gap:12px;padding:8px;border:1px solid #dce4eb;border-radius:10px;background:#fff}.atlas-task-image-preview[hidden]{display:none!important}',
  '.atlas-task-image-preview img{width:88px;height:68px;object-fit:cover;border-radius:7px;background:#f1f5f8}.atlas-task-image-preview span{flex:1;font-size:12px;color:#516875}',
  '.atlas-task-image-status{min-height:16px;margin-top:5px;font-size:11px;font-weight:600;color:#64748b}.atlas-task-image-status.error{color:#b42318}',
  '.atlas-task-card-image{display:inline-flex;flex-direction:column;align-items:flex-start;gap:5px;margin:6px 0 10px;color:#075f82;font-size:12px;font-weight:800;text-decoration:none}',
  '.atlas-task-card-image img{max-width:180px;max-height:140px;border:1px solid #dce4eb;border-radius:9px;object-fit:cover;background:#fff}',
  '@media(max-width:600px){.atlas-task-image-drop{align-items:flex-start;flex-direction:column}.atlas-task-image-preview img{width:70px;height:58px}}'
 ].join('');
 document.head.appendChild(style);
 const box=document.createElement('div');
 box.className='atlas-task-attachment';
 box.innerHTML='<strong>Imagen de apoyo (opcional)</strong><div id="atlasTaskImageDrop" class="atlas-task-image-drop" tabindex="0" role="button" aria-label="Arrastra una imagen o pulsa para seleccionarla"><span class="atlas-task-image-copy"><b>Arrastra aquí una imagen para aclarar la tarea</b><small>PNG, JPG o WebP · máximo 5 MB</small></span><button type="button" id="atlasTaskImageChoose">Elegir imagen</button></div><input id="atlasTaskImageInput" type="file" accept="image/png,image/jpeg,image/webp" hidden><div id="atlasTaskImagePreview" class="atlas-task-image-preview" hidden><img id="atlasTaskImageThumb" alt="Vista previa de la imagen adjunta"><span id="atlasTaskImageName"></span><button type="button" id="atlasTaskImageRemove">Quitar imagen</button></div><div id="atlasTaskImageStatus" class="atlas-task-image-status" role="status" aria-live="polite"></div>';
 notes.closest('label').insertAdjacentElement('afterend',box);
 const drop=box.querySelector('#atlasTaskImageDrop'),input=box.querySelector('#atlasTaskImageInput'),preview=box.querySelector('#atlasTaskImagePreview'),thumb=box.querySelector('#atlasTaskImageThumb'),name=box.querySelector('#atlasTaskImageName'),status=box.querySelector('#atlasTaskImageStatus'),choose=box.querySelector('#atlasTaskImageChoose'),remove=box.querySelector('#atlasTaskImageRemove');
 function showStatus(text,isError=false){message=text||'';status.textContent=message;status.classList.toggle('error',isError)}
 function display(){
  const src=selectedDataUrl||(existingAttachment&&existingAttachment.url&&!removeExisting?existingAttachment.url:'');
  drop.hidden=!!src||disabled;
  preview.hidden=!src;
  thumb.src=src||'';
  name.textContent=selectedDataUrl?'Imagen preparada para adjuntar':existingAttachment&&!removeExisting?'Imagen adjunta a esta tarea':'';
  remove.hidden=disabled||!src;
  input.disabled=disabled;
 }
 async function fileDataUrl(blob){return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('No se pudo leer la imagen.'));reader.readAsDataURL(blob)})}
 async function compress(file){
  if(!(file instanceof File))throw new Error('Selecciona un archivo de imagen.');
  const validTypes=['image/png','image/jpeg','image/webp'];
  if(!validTypes.includes(file.type))throw new Error('Elige una imagen PNG, JPG o WebP.');
  if(file.size>maxInputBytes)throw new Error('La imagen supera el límite de 5 MB.');
  if(!window.createImageBitmap)throw new Error('Este navegador no permite preparar la imagen. Prueba con Chrome actualizado.');
  const bitmap=await createImageBitmap(file),scale=Math.min(1,1800/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.84));
  if(!blob)throw new Error('No se pudo preparar la imagen.');
  if(blob.size>maxStoredBytes)throw new Error('La imagen optimizada supera el límite de 2 MB.');
  return await fileDataUrl(blob)
 }
 async function accept(file){
  if(disabled)return;
  showStatus('Preparando imagen…');
  try{selectedDataUrl=await compress(file);existingAttachment=null;removeExisting=false;showStatus('Imagen lista para guardar.');display()}
  catch(error){showStatus(String(error?.message||error),true)}
 }
 input.addEventListener('change',()=>{const file=input.files?.[0];if(file)processing=accept(file).finally(()=>{input.value=''})});
 choose.addEventListener('click',event=>{event.stopPropagation();if(!disabled)input.click()});
 drop.addEventListener('click',event=>{if(event.target===drop&&!disabled)input.click()});
 drop.addEventListener('keydown',event=>{if(!disabled&&(event.key==='Enter'||event.key===' ')){event.preventDefault();input.click()}});
 ['dragenter','dragover'].forEach(type=>drop.addEventListener(type,event=>{event.preventDefault();if(!disabled)drop.classList.add('dragging')}));
 ['dragleave','drop'].forEach(type=>drop.addEventListener(type,event=>{event.preventDefault();drop.classList.remove('dragging')}));
 drop.addEventListener('drop',event=>{if(disabled)return;const files=event.dataTransfer?.files;if(files?.length){if(files.length>1)showStatus('Se adjuntará la primera imagen.');processing=accept(files[0]).finally(()=>{input.value=''})}});
 remove.addEventListener('click',()=>{if(disabled)return;selectedDataUrl='';existingAttachment=null;removeExisting=true;showStatus('Se quitará la imagen al guardar.');display()});
 function reset(disable=false){selectedDataUrl='';existingAttachment=null;removeExisting=false;disabled=!!disable;input.value='';showStatus(disabled?'Este seguimiento automático no admite adjuntos.':'');display()}
 function setExisting(attachments){selectedDataUrl='';existingAttachment=(Array.isArray(attachments)?attachments:[]).find(file=>String(file.mime_type||'').startsWith('image/'))||null;removeExisting=false;disabled=false;input.value='';showStatus('');display()}
 function preparePayload(){return processing.then(()=>{if(disabled)return {};if(selectedDataUrl)return {attachmentData:selectedDataUrl};if(removeExisting)return {removeAttachment:true};return {}})}
 function render(task){const file=(Array.isArray(task?.attachments)?task.attachments:[]).find(item=>String(item.mime_type||'').startsWith('image/'));if(!file?.url)return '';return '<a class="atlas-task-card-image" href="'+esc(file.url)+'" target="_blank" rel="noopener" aria-label="Abrir imagen adjunta a la tarea"><img src="'+esc(file.url)+'" alt="Imagen de apoyo adjunta a la tarea" loading="lazy"><span>📎 Ver imagen adjunta</span></a>'}
 window.atlasInternalTaskAttachments={reset,setExisting,preparePayload,render};
 display();
})();