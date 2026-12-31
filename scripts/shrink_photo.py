"""Shrink face photos for ``vault.mjs``: square crop, 160 px JPEG, data URL."""

import base64
import io
import json
import sys

from PIL import Image, ImageOps

SIZE = 160


def shrink(path: str) -> str:
    """Return a photo as a small square JPEG data URL.

    Args:
        path (str): Picture file that Pillow can read.

    Returns:
        str: ``data:image/jpeg;base64,...``; camera metadata is not kept.
    """
    with Image.open(path) as source:
        upright = ImageOps.exif_transpose(source).convert("RGB")
        face = ImageOps.fit(upright, (SIZE, SIZE))
        out = io.BytesIO()
        face.save(out, "JPEG", quality=82)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode("ascii")


def main() -> None:
    """Print a JSON object mapping each readable input path to its data URL."""
    done = {}
    for path in sys.argv[1:]:
        try:
            done[path] = shrink(path)
        except OSError as error:
            print(f"Skipped {path}: {error}", file=sys.stderr)
    json.dump(done, sys.stdout)


if __name__ == "__main__":
    main()
