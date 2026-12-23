"""Compare two screenshots in a patch of camera picture away from the HUD.
Prints the mean pixel change; a live camera preview changes, a frozen one doesn't."""
import sys
from PIL import Image, ImageChops, ImageStat

a = Image.open(sys.argv[1]).convert('RGB')
b = Image.open(sys.argv[2]).convert('RGB')
w, h = a.size
box = (int(w * 0.30), int(h * 0.45), int(w * 0.42), int(h * 0.55))
d = ImageChops.difference(a.crop(box), b.crop(box))
print(f'{sum(ImageStat.Stat(d).mean) / 3:.2f}')
