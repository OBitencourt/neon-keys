"use client";

import Image, { type ImageProps } from "next/image";
import { useState } from "react";

// Usar o otimizador apenas com as origens configuradas no Next.js.
function optimized(src: string) {
  if (src.startsWith("/") && !src.startsWith("//")) return true;
  try {
    const url = new URL(src);
    return url.protocol === "https:" && (
      url.hostname === "shared.fastly.steamstatic.com" ||
      url.hostname === "shared.akamai.steamstatic.com" ||
      (url.hostname === "shared.steamstatic.com" && url.pathname.startsWith("/store_item_assets/steam/apps/"))
    );
  } catch {
    return false;
  }
}

export function GameImage({ src, alt, ...props }: ImageProps & { src: string }) {
  const [failed, setFailed] = useState("");
  const supported = optimized(src);
  if (!src || failed === src || (!supported && !src.startsWith("https://"))) {
    return <span className="grid h-full place-items-center text-center text-xs text-neon-gray">Artwork unavailable</span>;
  }
  return <Image {...props} src={src} alt={alt} referrerPolicy="no-referrer"
    unoptimized={!supported} onError={() => setFailed(src)} />;
}
