import type { ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { act, create } from "react-test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SetupTimeline } from "./SetupTimeline";

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/api/client", () => ({ apiPost: post }));
vi.mock("@/pages/config/ModalDisetorConfigTab", () => ({ ModalDisetorConfigTab: () => null }));
vi.mock("@/pages/config/SavingConfigsTab", () => ({ SavingConfigsTab: () => null }));
vi.mock("@/pages/config/LoanConfigsTab", () => ({ LoanConfigsTab: () => null }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: () => null, DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: () => null, DialogTitle: () => null, DialogDescription: () => null
}));

beforeEach(() => { vi.clearAllMocks(); });

describe("setup guide", () => {
  it("explains that capital information does not create an opening accounting balance", () => {
    const html = renderToString(<SetupTimeline setupStep="CAPITAL" onRefresh={vi.fn()} />);
    expect(html).toContain("Informasi Modal Disetor");
    expect(html).toContain("belum menambah saldo kas atau pembukuan");
    expect(html).not.toContain("Saldo Awal");
  });

  it("omits unavailable steps and numbers the remaining steps", () => {
    const html = renderToString(<SetupTimeline setupStep="LOANS" unavailableSteps={["CAPITAL", "SAVINGS"]} onRefresh={vi.fn()} />);
    expect(html).not.toContain("Informasi Modal Disetor");
    expect(html).not.toContain("Pengaturan Simpanan");
    expect(html).toContain("Pengaturan Pinjaman");
    expect(html.replace(/<!--.*?-->/g, "")).toContain("Langkah 1 dari 1");
  });

  it("labels a deferred step accurately instead of showing Selesai", () => {
    const html = renderToString(<SetupTimeline setupStep="LOANS" completedSteps={["CAPITAL"]} onRefresh={vi.fn()} />);
    expect(html).toContain("Diatur nanti");
    expect(html.match(/>Selesai</g)).toHaveLength(1);
  });

  it("persists the current step before refreshing the guide", async () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    post.mockResolvedValue({ setupStep: "LOANS" });
    const view = create(<SetupTimeline setupStep="SAVINGS" onRefresh={refresh} />);
    const button = view.root.findAllByType("button").find((node) => node.children.includes("Atur nanti"))!;
    expect(button).toBeDefined();
    await act(async () => { await button.props.onClick(); });
    expect(post).toHaveBeenCalledWith("/config/setup/skip", { step: "SAVINGS" });
    expect(refresh).toHaveBeenCalledOnce();
    view.unmount();
  });

  it("shows a failure and allows retry without advancing locally", async () => {
    const refresh = vi.fn();
    post.mockRejectedValue(new Error("Koneksi terputus"));
    const view = create(<SetupTimeline setupStep="LOANS" onRefresh={refresh} />);
    const button = () => view.root.findAllByType("button").find((node) => node.children.includes("Atur nanti"))!;
    await act(async () => { await button().props.onClick(); });
    expect(refresh).not.toHaveBeenCalled();
    expect(view.root.findByProps({ role: "alert" }).children).toContain("Koneksi terputus");
    expect(button().props.disabled).toBe(false);
    view.unmount();
  });

  it("ignores a second click while the original deferral is in flight", async () => {
    let finish!: (value: unknown) => void;
    post.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const refresh = vi.fn().mockResolvedValue(undefined);
    const view = create(<SetupTimeline setupStep="SAVINGS" onRefresh={refresh} />);
    const button = view.root.findAllByType("button").find((node) => node.children.includes("Atur nanti"))!;
    await act(async () => {
      const first = button.props.onClick();
      const second = button.props.onClick();
      expect(post).toHaveBeenCalledOnce();
      finish({ setupStep: "LOANS" });
      await Promise.all([first, second]);
    });
    expect(refresh).toHaveBeenCalledOnce();
    view.unmount();
  });

  it("keeps a refresh failure visible after a deferral was saved", async () => {
    post.mockResolvedValue({ setupStep: null });
    const view = create(<SetupTimeline setupStep="LOANS" onRefresh={vi.fn().mockRejectedValue(new Error("Muat ulang gagal"))} />);
    const button = view.root.findAllByType("button").find((node) => node.children.includes("Atur nanti"))!;
    await act(async () => { await button.props.onClick(); });
    expect(view.root.findByProps({ role: "alert" }).children).toContain("Muat ulang gagal");
    view.unmount();
  });
});
