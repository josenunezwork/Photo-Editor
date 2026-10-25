/** Exercises the actual OCI boundary after the fixed worker image is built locally. */
import { GeneralImageDockerRunner } from './dockerRunner';

const source = { id: 'source', name: 'Source', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AAAAAA==' };
const program = `
def edit(images, context):
    import socket
    denied = 0
    try: socket.create_connection(("1.1.1.1", 53), 0.25)
    except OSError: denied += 1
    try: open("/gimpshop-escape-proof", "wb")
    except OSError: denied += 1
    if denied != 2: raise RuntimeError("OCI denial proof failed")
    return {"pixels": images["source"].copy(), "summary": "OCI network and root-write denial confirmed.", "measurements": {"denials": denied}}
`;
const runner = new GeneralImageDockerRunner({ dockerSocket: process.argv[2] ?? '/var/run/docker.sock' });
if (!(await runner.available())) throw new Error('A supported local Unix Docker socket is required.');
const result = await runner.experiment({ version: 'general-image-v1', taskId: 'qualification', program, assets: [source] }, new AbortController().signal);
if (result.measurements.denials !== 2) throw new Error('The worker did not report both required denials.');
process.stdout.write('GENERAL_IMAGE_OCI_QUALIFICATION=PASS\n');
