"""Pack the 24 frames of the Matrix dove into one texture for the gallery wall.
Three grey frames travel in each tile (one per colour channel), eight tiles in a 4 x 2 sheet.
   python3 tools/make_dove.py FRAMES_DIR art/dove-frames.webp art/dove.jpg      (frames: 00.png ... 23.png, 4:3)
"""
import sys, cv2, numpy as np
src, sheet, cover = sys.argv[1:4]; W, H = 640, 480
f = [cv2.resize(cv2.imread(f'{src}/{i:02d}.png', 0), (W, H), interpolation=cv2.INTER_AREA) for i in range(24)]
f = [np.clip(np.round(x / 255 * 15) * 17, 0, 255).astype(np.uint8) for x in f]
out = np.zeros((2 * H, 4 * W, 3), np.uint8)
for k in range(8): out[k // 4 * H:(k // 4 + 1) * H, k % 4 * W:(k % 4 + 1) * W] = np.dstack([f[k * 3 + 2], f[k * 3 + 1], f[k * 3]])
cv2.imwrite(sheet, out, [cv2.IMWRITE_WEBP_QUALITY, 101])
cv2.imwrite(cover, cv2.resize(cv2.imread(f'{src}/07.png'), (1040, 780)), [cv2.IMWRITE_JPEG_QUALITY, 82])
