/** Reads one of the samples this app ships, by the address the build gave it. Rejects when it cannot be read, as without a connection. */
export async function readSampleFile(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Sample unavailable');
  return response.blob();
}
