import { splitLayerCopyName } from '@/lib/layer/layerNames';

export function LayerName({ name }: { name: string }) {
  const { base, suffix } = splitLayerCopyName(name);
  return (
    <span className="flex min-w-0">
      <span className="flex max-w-full min-w-0" dir="auto">
        <span className="min-w-0 truncate">{base}</span>
        {suffix ? <span className="shrink-0 whitespace-pre">{suffix}</span> : null}
      </span>
    </span>
  );
}
