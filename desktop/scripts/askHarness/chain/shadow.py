"""The engine's own contact shadow for one step of a chain: shadow.py <photo.png> <mask.png> <out.png> <settings as JSON>."""
import importlib.util, json, os, sys
import numpy as np
from PIL import Image

photo, mask, out, settings = sys.argv[1:5]
at = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../../scripts/generalImageWorker/contactShadow.py')
spec = importlib.util.spec_from_file_location('contact_shadow', at)
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)
image = np.array(Image.open(photo).convert('RGBA'))
subject = np.array(Image.open(mask).convert('L'), dtype=np.float32) / 255
made = tool.add_contact_shadow(image, subject, **json.loads(settings))
Image.fromarray(made['pixels']).save(out)
print(json.dumps({'grounded': len(made['subjects']), 'notGrounded': len(made['ungrounded'])}))
