import { useEffect } from "react";
import { PAGE_DESCRIPTION, PAGE_TITLE } from "@/seo/content";

const titles: Record<string, string> = {
  "/": PAGE_TITLE,
  "/mitra": "Program mitra — NexCoop",
  "/mitra/daftar": "Daftar jadi mitra — NexCoop",
  "/register": "Daftarkan koperasi — NexCoop",
  "/checkout": "Pembayaran koperasi — NexCoop",
  "/checkout/resume": "Lanjutkan pendaftaran — NexCoop",
  "/login": "Masuk — NexCoop",
  "/login/legacy": "Buka workspace — NexCoop"
};

/** Restore document metadata when leaving the public feature for the dashboard. */
export function useOnboardingMetadata(pathname: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = titles[pathname] ?? "NexCoop";
    const restore = Object.entries({
      description: PAGE_DESCRIPTION,
      "theme-color": "#0d0f15",
      referrer: "strict-origin-when-cross-origin"
    }).map(([name, content]) => {
      const existing = document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
      const element = existing ?? document.createElement("meta");
      const previous = element.getAttribute("content");
      element.name = name;
      element.content = content;
      if (!existing) document.head.append(element);
      return () => {
        if (!existing) element.remove();
        else if (previous === null) element.removeAttribute("content");
        else element.content = previous;
      };
    });
    return () => {
      document.title = previousTitle;
      restore.forEach((reset) => reset());
    };
  }, [pathname]);
}
