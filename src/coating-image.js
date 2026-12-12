export function loadCoatingImage(createImage, path) {
  return new Promise((resolve, reject) => {
    const image = createImage();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('外壳贴图暂时无法打开'));
    image.src = path;
  });
}

export function loadWebCoatingImage(path) {
  const embedded = document.getElementById(path);
  return loadCoatingImage(() => new Image(), embedded?.textContent.trim() || './' + path);
}
