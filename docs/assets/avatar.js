// Small face photos for people. A photo is stored in the tree itself, as a
// small JPEG data URL in `person.avatar`, so it travels with the `.kula` file
// into a vault. Everything but `shrinkPhoto` is pure, so Node can use it too.

/** Width and height of a stored photo, in pixels. */
export const AVATAR_SIZE = 160;

const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_LENGTH = 100_000;

/**
 * Accept only a small embedded picture, so a tree from someone else cannot make
 * the page fetch an outside address or carry markup.
 *
 * @param {unknown} value `person.avatar` as found in a tree.
 * @returns {string} The data URL, or an empty string.
 */
export function safeAvatar(value) {
  return typeof value === "string" && value.length <= MAX_LENGTH && DATA_URL.test(value) ? value : "";
}

const plain = (text) => String(text ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Who a photo belongs to, going by its file name: a person's ID (`D021.jpg`),
 * ID followed by anything (`D021 Vish.jpg`), uid, or full name
 * (`Vish Ganapathy.jpg`, `vish-ganapathy.jpg`). A leading
 * `avatar-` or `photo-` is ignored.
 *
 * @param {string} fileName File name, with or without folders.
 * @param {Object[]} people People of the tree.
 * @returns {Object|null} The one matching person; null when none or several match.
 */
export function matchPhoto(fileName, people) {
  const stem = String(fileName).split(/[\\/]/).pop().replace(/\.[^.]+$/, "")
    .replace(/^(avatar|photo)[\s_-]+/i, "");
  const first = stem.split(/[\s_]+/)[0].toLowerCase();
  const byId = people.filter((p) => [p.id, p.uid].some((id) => id && [stem.toLowerCase(), first].includes(String(id).toLowerCase())));
  if (byId.length === 1) return byId[0];
  const byName = people.filter((p) => plain(p.name?.display) && plain(p.name.display) === plain(stem));
  return byName.length === 1 ? byName[0] : null;
}

/**
 * Crop a picture to a centred square and shrink it. Browser only.
 *
 * @param {Blob} file A picture the browser can read (JPEG, PNG, WebP).
 * @returns {Promise<string>} JPEG data URL.
 * @throws {Error} When the browser cannot read the picture.
 */
export async function shrinkPhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIZE;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}
