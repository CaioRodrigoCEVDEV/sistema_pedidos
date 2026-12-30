import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import App from "../src/App.jsx";
import { createTestApi } from "./fixtures/api.js";

function setup(path) {
  const api = createTestApi(), user = userEvent.setup();
  vi.stubGlobal("fetch", vi.fn(api.fetch));
  vi.stubGlobal("confirm", vi.fn(() => true));
  window.OrderUpTheme = { get: () => "light", set: vi.fn() };
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
  return { api, user };
}

describe("fase 4 · pedidos e devoluções", () => {
  it("confirma um pedido pelo detalhe e mantém a navegação React", async () => {
    const { api, user } = setup("/pedidos");
    await screen.findByRole("heading", { name: "Pedidos" });
    await user.click(await screen.findByRole("button", { name: "Ver detalhes" }));
    const dialog = await screen.findByRole("dialog", { name: "Pedido #21" });
    expect((await within(dialog).findByText("21/09/2026")).getAttribute("datetime")).toBe("2026-09-21");
    await user.click(within(dialog).getByRole("button", { name: "Confirmar pedido" }));
    expect(api.calls.some((call) => call.path === "/pedidos/confirmar/21" && call.method === "PUT")).toBe(true);
    await user.click(screen.getByRole("link", { name: "Devoluções", exact: true }));
    await screen.findByRole("heading", { name: "Devoluções" });
  });

  it("busca pelo vendedor ou número em qualquer data e reaplica o período com a busca vazia", async () => {
    const { api, user } = setup("/pedidos");
    const search = await screen.findByRole("searchbox", { name: "Nome do vendedor ou número do pedido" });
    const period = screen.getByLabelText("Período");

    await user.selectOptions(period, "personalizado");
    await user.type(screen.getByLabelText("De"), "2026-10-01");
    await user.click(screen.getByRole("button", { name: "Buscar" }));
    await screen.findByText("Nenhum pedido encontrado neste período.");
    await user.type(search, " ana ");
    expect(period.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Buscar" }));
    await screen.findByText("Ana Vendas");
    expect(api.calls.some((call) =>
      call.path === "/pedidos/pendentes" && call.query.get("q") === "ana" && !call.query.has("dataInicio")
    )).toBe(true);

    await user.click(screen.getByRole("button", { name: "Confirmados" }));
    await screen.findByText("Nenhum pedido encontrado para esta busca.");
    await user.clear(search);
    await user.type(search, "#20{Enter}");
    await screen.findByText("Bruno Vendas");
    await user.click(screen.getByRole("button", { name: "Ver detalhes" }));
    const dialog = await screen.findByRole("dialog", { name: "Pedido #20" });
    expect(await within(dialog).findByText("20/09/2026")).toBeTruthy();
    await user.click(within(dialog).getByText("Fechar"));
    await user.clear(search);
    expect(period.disabled).toBe(false);
    await user.type(search, "{Enter}");
    await screen.findByText("Nenhum pedido encontrado neste período.");
  });

  it("cancela pedidos pendentes em lote", async () => {
    const { api, user } = setup("/pedidos");
    await screen.findByText("#21");
    await user.click(screen.getByRole("checkbox", { name: "Selecionar pedido 21" }));
    await user.click(screen.getByRole("button", { name: "Cancelar selecionados (1)" }));
    expect(api.calls.some((call) => call.path === "/pedidos/cancelar" && call.body.pvcods[0] === 21)).toBe(true);
  });

  it("remove um pedido cancelado externamente e atualiza o total sem recarregar a página", async () => {
    let updates;
    class TestEventSource extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      close = vi.fn();
      constructor(path) { super(); this.path = path; updates = this; }
    }
    vi.stubGlobal("EventSource", TestEventSource);
    const { api, user } = setup("/pedidos");
    await user.click(await screen.findByRole("button", { name: "Confirmados" }));
    await screen.findByText("#20");
    await user.click(screen.getByRole("button", { name: "Ver detalhes" }));
    await screen.findByRole("dialog", { name: "Pedido #20" });

    expect(updates.path).toBe("/pedidos/eventos");
    await api.fetch("/pedidos/cancelar/20", { method: "PUT", body: "{}" });
    updates.dispatchEvent(new Event("pedidos"));
    await waitFor(() => {
      expect(screen.queryByText("#20")).toBeNull();
      expect(screen.queryByRole("dialog", { name: "Pedido #20" })).toBeNull();
      const total = screen.getByText("Confirmados", { selector: "p" }).parentElement;
      expect(within(total).getByText("0")).toBeTruthy();
    });
    expect(screen.getByText("Nenhum pedido encontrado neste período.")).toBeTruthy();

    await user.click(screen.getByRole("link", { name: "Devoluções", exact: true }));
    await screen.findByRole("heading", { name: "Devoluções" });
    expect(updates.close).toHaveBeenCalledOnce();
  });

  it("registra devolução com reposição de estoque", async () => {
    const { api, user } = setup("/devolucoes");
    await screen.findByText("Tela teste");
    await user.click(screen.getByRole("button", { name: "Devolver" }));
    const dialog = await screen.findByRole("dialog", { name: "Devolver item do pedido #20" });
    await user.type(within(dialog).getByLabelText("Motivo"), "Troca solicitada");
    await user.click(within(dialog).getByRole("button", { name: "Confirmar devolução" }));
    const call = api.calls.find((item) => item.path === "/devolucoes" && item.method === "POST");
    expect(call.body).toMatchObject({ pvcod: 20, procod: 1, quantidade: 1, reporEstoque: true });
    await screen.findByText("Troca solicitada");
  });
});
