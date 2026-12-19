import { TEXT_SIZES, setTextSize, useTextSize } from '../prefs.js';

// Smaller text fits more of a conversation on the screen; the choice is kept on this device.
export default function TextSize() {
  const size = useTextSize();
  const index = TEXT_SIZES.indexOf(size);
  return (
    <div className="text-size" role="group" aria-label="Text size">
      <span className="text-size-label">Text {Math.round((size / 16) * 100)}%</span>
      <button className="icon-button" disabled={index === 0} onClick={() => setTextSize(TEXT_SIZES[index - 1]!)} aria-label="Smaller text">
        <span className="text-size-glyph small">A</span>
      </button>
      <button className="icon-button" disabled={index === TEXT_SIZES.length - 1} onClick={() => setTextSize(TEXT_SIZES[index + 1]!)} aria-label="Larger text">
        <span className="text-size-glyph">A</span>
      </button>
    </div>
  );
}
