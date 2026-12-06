import { useQuery } from "@tanstack/react-query";
import { signedUrlFor, type ProductAttachment } from "@/lib/product-attachments";

export function ProductImage({ file, name }: { file: ProductAttachment; name: string }) {
  const url = useQuery({
    queryKey: ["product-image", file.path],
    queryFn: () => signedUrlFor(file.path),
    staleTime: 25 * 60_000,
    refetchInterval: 30 * 60_000,
  });
  return <figure className="grid min-h-32 place-items-center overflow-hidden rounded-lg border border-border bg-muted/25">
    {url.data ? <img className="max-h-64 max-w-full object-contain" src={url.data} alt={name} />
      : <p className="p-4 text-sm text-muted-foreground">{url.isError ? "Product image could not be loaded." : "Loading product image…"}</p>}
  </figure>;
}
