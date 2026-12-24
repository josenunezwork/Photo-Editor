import { setMozjpegEncoder } from './exportEncoders';
import { encodeMozjpeg } from './mozjpegEncode';

// Importing this module opts a bundle into high-compression JPEG export. Only the export page path and the
// export encode worker import it, so the MozJPEG glue is never inlined into the other IIFE workers.
setMozjpegEncoder(encodeMozjpeg);
