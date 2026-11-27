"""Plant a known straight foreground on three backdrops using dev shop photos."""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, distance_transform_edt, gaussian_filter, label

PRODUCTS = (
    'lockers-1000/01-61362GY-A_f1.jpg',
    'lockers-1000/02-62362TN-A_f.jpg',
    'lockers-1000/03-63362BL-A_f1.jpg',
    'lockers-1000/07-51365GY-A_f.jpg',
    'lockers-1000/23-71024TN-A_f.jpg',
    'lockers-1000/29-41361SW_f.jpg',
    'lockers-1000/31-47361ST-BE_ff.jpg',
    'lockers-1000/56-DesignerWoodLockers.jpg',
    'lockers-1000/73-92368BLU-A_Featured.png',
    'lockers-1000/79-92368gy-u_f2.jpg',
)


def linear(rgb):
    rgb = np.asarray(rgb, dtype=np.float32) / 255
    return np.where(rgb <= .04045, rgb / 12.92, ((rgb + .055) / 1.055) ** 2.4)


def encode(rgb):
    rgb = np.clip(rgb, 0, 1)
    return np.rint(255 * np.where(rgb <= .0031308, rgb * 12.92, 1.055 * rgb ** (1 / 2.4) - .055)).astype(np.uint8)


def downsample(value, size):
    if value.ndim == 3:
        return np.stack([downsample(value[:, :, c], size) for c in range(value.shape[2])], -1)
    return np.asarray(Image.fromarray(value.astype(np.float32)).resize(size, Image.Resampling.BOX))


def plant(source, texture, root):
    rgb = np.asarray(Image.open(source).convert('RGB'))
    height, width = rgb.shape[:2]
    size = tuple(round(d * 320 / max(width, height)) for d in (width, height))
    # Build an independent reference silhouette from the largest visible component on studio white.
    # Use real interior texture and plant our own subpixel alpha over the original edge pixels.
    clusters, _ = label(np.min(rgb, axis=2) < 228, structure=np.ones((3, 3)))
    sizes = np.bincount(clusters.ravel())
    sizes[0] = 0
    silhouette = clusters == sizes.argmax()
    interior = distance_transform_edt(silhouette) > 2
    nearest = distance_transform_edt(~interior, return_distances=False, return_indices=True)
    fg = linear(rgb[tuple(nearest)])
    alpha = gaussian_filter(silhouette.astype(np.float32), .55)
    kind = source.stem
    root.mkdir(parents=True, exist_ok=True)
    small_a = downsample(alpha, size)
    small_fg = downsample(fg * alpha[:, :, None], size) / np.maximum(small_a[:, :, None], 1e-9)
    # Model a coarse segmentation that includes a one-working-pixel lip of backdrop.
    prior = gaussian_filter(binary_dilation(small_a >= .5).astype(np.float32), .55)
    Image.fromarray(np.rint(prior * 255).astype(np.uint8)).save(root / f'{kind}-prior.png')
    for grid, a, f in [('native', alpha, fg), ('preview', small_a, small_fg)]:
        truth = np.dstack([encode(f), np.rint(a * 255).astype(np.uint8)])
        Image.fromarray(truth).save(root / f'{kind}-{grid}-truth.png')
        d = distance_transform_edt(a >= .5) + distance_transform_edt(a < .5)
        Image.fromarray((d <= 6).astype(np.uint8) * 255).save(root / f'{kind}-{grid}-band.png')
    for name, backdrop in [('light', linear([245, 244, 241])), ('dark', linear([28, 37, 44])),
                           ('textured', linear(np.asarray(texture.resize((width, height)))))]:
        scene = fg * alpha[:, :, None] + backdrop * (1 - alpha[:, :, None])
        Image.fromarray(encode(scene)).save(root / f'{kind}-native-{name}.png')
        Image.fromarray(encode(downsample(scene, size))).save(root / f'{kind}-preview-{name}.png')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dev_shop_root', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    backdrop = Image.open(args.dev_shop_root / 'composites/warehouse-lockers-composite.webp').convert('RGB')
    for product in PRODUCTS:
        plant(args.dev_shop_root / product, backdrop, args.output)
