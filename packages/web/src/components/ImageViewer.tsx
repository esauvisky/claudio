import Sheet from './Sheet.js';

export type ViewedImage = { src: string; name: string };

// One image at the size of the screen. Pinch zoom is the browser's own; Save downloads the file.
export default function ImageViewer({ image, onClose }: { image: ViewedImage | null; onClose: () => void }) {
  return (
    <Sheet open={image !== null} title={image === null ? '' : image.name} className="viewer" onClose={onClose}>
      {image !== null && (
        <>
          <div className="viewer-frame">
            <img src={image.src} alt={image.name} />
          </div>
          <div className="viewer-actions">
            <a className="button" href={image.src} download={image.name.length > 0 ? image.name : 'image'}>
              Save
            </a>
          </div>
        </>
      )}
    </Sheet>
  );
}
