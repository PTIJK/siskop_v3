import { useEffect, useState } from "react";
import { apiDownload } from "@/api/client";

export function useKtpPreview(path?: string | null) {
  const [preview, setPreview] = useState<{ path: string; url: string | null; type?: string }>();

  useEffect(() => {
    if (!path) return;
    let active = true;
    let url: string | undefined;
    if (/^\/uploads\/ktp\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_.-]{1,200}\.(jpg|jpeg|png|pdf)$/.test(path) && !path.includes("..")) {
      void apiDownload(path).then((file) => {
        if (!active) return;
        url = URL.createObjectURL(file);
        setPreview({ path, url, type: file.type });
      }).catch(() => {
        if (active) setPreview({ path, url: null });
      });
    } else {
      setPreview({ path, url: null });
    }
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
      setPreview((current) => current?.path === path ? undefined : current);
    };
  }, [path]);

  return path && preview?.path === path ? preview : undefined;
}

export function KtpDocument({ url, type, className, onLoad }: {
  url: string;
  type?: string;
  className: string;
  onLoad?: () => void;
}) {
  return type === "application/pdf"
    ? <iframe src={url} title="Dokumen KTP" className={className} onLoad={onLoad} />
    : <img src={url} alt="Foto KTP" className={className} onLoad={onLoad} />;
}
