// Inicio filtro
// filtro de data: formata Date para yyyy-mm-dd
function toInputDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

var select = document.getElementById("filtroPeriodoSelect");
var inputInicio = document.getElementById("filtroDataInicio");
var inputFim = document.getElementById("filtroDataFim");
var btnAplicar = document.getElementById("btnAplicarFiltroPeriodo");
var btnLimpar = document.getElementById("btnLimparFiltroPeriodo");
var tabelaConfirmados = document.getElementById("corpoTabelaConfirmados"); // onde preencher
var tabelaPendentes = document.getElementById("corpoTabela");
var tabelaConfirmadosMobile = document.getElementById(
  "corpoTabelaConfirmadosMobile"
);
var tabelaPendentesMobile = document.getElementById("corpoTabelaMobile");

function setRange(startDate, endDate) {
  inputInicio.value = startDate ? toInputDate(startDate) : "";
  inputFim.value = endDate ? toInputDate(endDate) : "";
}

function enableDateInputs(enable) {
  inputInicio.disabled = !enable;
  inputFim.disabled = !enable;
}

function applyPreset(preset) {
  const today = new Date();
  let start = null;
  let end = null;

  if (preset === "hoje") {
    start = new Date(today);
    end = new Date(today);
  } else if (preset === "ult7") {
    // últimos 7 dias: de (hoje -6) até hoje -> 7 dias inclusive
    start = new Date(today);
    start.setDate(today.getDate() - 6);
    end = new Date(today);
  } else if (preset === "ult30") {
    start = new Date(today);
    start.setDate(today.getDate() - 29);
    end = new Date(today);
  } else if (preset === "todos") {
    start = null;
    end = null;
  } else if (preset === "personalizado") {
    // não altera valores, apenas habilita edição
  }

  setRange(start, end);
  enableDateInputs(preset === "personalizado");
}

// on change do select
select.addEventListener("change", function () {
  applyPreset(this.value);
});

// limpar botão
btnLimpar.addEventListener("click", function () {
  select.value = "todos";
  applyPreset("todos");
  // opcional: limpar tabela
  tabelaConfirmados.innerHTML = "";
  tabelaPendentes.innerHTML = "";
  if (tabelaConfirmadosMobile) tabelaConfirmadosMobile.innerHTML = "";
  if (tabelaPendentesMobile) tabelaPendentesMobile.innerHTML = "";
});

// Fim filtro

function formatarMoeda(valor) {
  return Number(valor).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

// Escapa valores dinâmicos antes de injetar em HTML
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, function (c) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c];
  });
}

// Card de pedido usado nas listagens mobile (padrão .ou-mobile-card do DS)
function criarCardPedidoMobile(dado, status, comCheckbox) {
  const pvcod = dado.pvcod;
  const canal = escapeHtml(dado.pvcanal || "—");
  const vendedor = escapeHtml(dado.usunome || "Sem Vendedor");
  const valor = formatarMoeda(dado.pvvl);

  const checkboxHtml = comCheckbox
    ? `<input type="checkbox" class="form-check-input check-pedido" data-pvcod="${pvcod}" aria-label="Selecionar pedido ${pvcod}" />`
    : "";

  const acaoHtml =
    status === "confirmados"
      ? `<button type="button" class="button-color-4" onclick="abriDetalhePedido(${pvcod}, 'confirmados')">
          <i class="fa-solid fa-eye"></i> Detalhes
        </button>`
      : `<button type="button" class="button-color-3" onclick="abriDetalhePedido(${pvcod})">
          <i class="fa-solid fa-wrench"></i> Detalhes
        </button>`;

  const card = document.createElement("div");
  card.className = "ou-mobile-card";
  card.innerHTML = `
    <div class="ou-mobile-card__head">
      ${checkboxHtml}
      <span class="ou-mobile-card__identity">
        <span class="ou-mobile-card__name">Pedido #${pvcod}</span>
        <span class="ou-mobile-card__fantasia">${canal}</span>
      </span>
    </div>
    <div class="ou-mobile-card__info">
      <div class="ou-mobile-card__block">
        <span class="ou-mobile-card__label">Vendedor</span>
        <span class="ou-mobile-card__value ou-mobile-card__value--wrap">${vendedor}</span>
      </div>
      <div class="ou-mobile-card__block">
        <span class="ou-mobile-card__label">Valor</span>
        <span class="ou-mobile-card__value">${valor}</span>
      </div>
    </div>
    <div class="ou-mobile-card__foot">
      ${acaoHtml}
    </div>
  `;
  return card;
}

// Estado vazio reutilizado nas listagens mobile
function criarEstadoVazioMobile(icone, titulo, texto) {
  return `<div class="ou-empty">
    <span class="ou-empty__icon"><i class="bi ${icone}"></i></span>
    <span class="ou-empty__title">${titulo}</span>
    <span class="ou-empty__text">${texto}</span>
  </div>`;
}

//buscar usuario logado
async function buscarUsuario() {
  try {
    const response = await fetch(`${BASE_URL}/usuario/viuversao`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      credentials: "include",
    });
    if (response.ok) {
      const data = await response.json();
      return data.usucod;
    } else {
      console.error("Erro ao buscar usuário:", response.statusText);
      return null;
    }
  } catch (error) {
    console.error("Erro na requisição:", error);
    return null;
  }
}

// Carrega os totais de marcas, modelos, tipos e peças
// função para atualizar os cards de totais (pode ser chamada após confirmar/cancelar)
let totalsRequest = 0;
async function atualizarTotaisPedidos() {
  const requestId = ++totalsRequest;
  try {
    const [pedidos, pvBalcao, pvEntrega, pvConfirmados] = await Promise.all([
      fetch(`${BASE_URL}/pedidos/pendentescount`).then((r) => r.json()),
      fetch(`${BASE_URL}/pedidos/balcao`).then((r) => r.json()),
      fetch(`${BASE_URL}/pedidos/entrega`).then((r) => r.json()),
      fetch(`${BASE_URL}/pedidos/total/confirmados`).then((r) => r.json()),
    ]);

    if (requestId !== totalsRequest) return;
    const setText = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };

    setText("totalPedPendentes", pedidos?.[0]?.count ?? 0);
    setText("totalPedBalcao", pvBalcao?.[0]?.count ?? 0);
    setText("totalPedEntrega", pvEntrega?.[0]?.count ?? 0);
    setText("totalPedConfirmados", pvConfirmados?.[0]?.count ?? 0);
  } catch (err) {
    console.error("Erro ao carregar totais", err);
  }
}

// expõe a função para uso externo (ex: chamar após confirmar/cancelar)
window.atualizarTotaisPedidos = atualizarTotaisPedidos;

// chama uma vez ao carregar a página
ouOnLoad(() => {
  atualizarTotaisPedidos();
  //console.log(localStorage.getItem("usucod"));
});

async function abriDetalhePedido(pvcod, status = "pendentes") {
  try {
    // tenta buscar detalhes do pedido (ajuste endpoint se necessário)
    const res = await fetch(`${BASE_URL}/pedido/detalhe/${pvcod}`);
    const data = await res.json();
    const pedido = data.pedido || data || {};

    // cria modal se não existir
    let modalEl = document.getElementById("pedidoDetalheModal");

    if (!modalEl) {
      modalEl = document.createElement("div");
      modalEl.id = "pedidoDetalheModal";
      modalEl.className = "modal fade";
      modalEl.tabIndex = -1;
      document.body.appendChild(modalEl);
    }

    // Atualiza o conteúdo do modal dinamicamente
    modalEl.innerHTML = `
      <div class="modal-dialog modal-lg modal-dialog-centered ou-pedido-modal">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title">Detalhes do Pedido #${pvcod}${status === "confirmados" ? ' <span class="badge bg-success ms-2">Aprovado</span>' : ''}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
          </div>
          <div class="modal-body">
            <div id="pedidoDetalheConteudo">Carregando...</div>
          </div>
          <div class="modal-footer">
            <button type="button" id="btnCancelarPedidoModal" class="btn btn-danger">Cancelar Pedido</button>
            ${
              status !== "confirmados"
                ? '<button type="button" id="btnConfirmarPedidoModal" class="btn btn-success w-25">Confirmar Pedido</button>'
                : '<button type="button" id="btnEditarPedidoModal" class="btn btn-warning"><i class="bi bi-pencil-square me-1"></i>Editar Pedido</button>'
            }
            <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Fechar</button>
          </div>
        </div>
      </div>
    `;

    // Aqui você pode inicializar o Bootstrap Modal
    const bootstrapModal = new bootstrap.Modal(modalEl);
    bootstrapModal.show();

    const linhasItens = pedido.length
      ? pedido
          .map((it, i) => {
            const descricao = it.prodes || "";
            const cornome = it.pviprocorid ? ` (${it.cornome})` : "";
            const qtd = it.pviqtde ?? 0;
            const preco = it.pvivl ?? 0;
            const subtotal = it.pvivl * it.pviqtde ?? 0;
            const procod = it.pviprocod || 0;
            const pviprocorid = it.pviprocorid || "";
            const pv = it.pvcod || pvcod;
            // For confirmed orders: inputs are disabled by default (enabled when "Editar" is clicked)
            const inputDisabled = status === "confirmados" ? "disabled" : "";
            return `<tr class="ou-detail-item">
              <td class="text-center" data-procod="${procod}" data-pviprocorid="${pviprocorid}">${i + 1}</td>
              <td>${descricao}${cornome}</td>
              <td style="padding: 0.2rem;" data-label="Qtd.">
                <input type="number" class="form-control form-control-sm text-end qtd-input" 
                      data-procod="${procod}"
                      data-pviprocorid="${pviprocorid}"
                      value="${Math.floor(qtd)}" 
                      min="0"
                      ${inputDisabled}
                      style="width: 100%; height: auto; border-radius: 0.25rem; padding: 0.25rem;">
              </td>
              <td class="text-end" data-label="Unit.">${formatarMoeda(preco)}</td>
              <td class="text-end" data-label="Subtotal">${formatarMoeda(subtotal)}</td>
              <td class="text-center">

              </td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="text-center">Nenhum item encontrado</td></tr>`;

    const totalPedido = pedido.reduce(
      (acc, item) => acc + (item.pvivl * item.pviqtde ?? 0),
      0
    );

    const conteudoHtml = `
      <div class="table-responsive">
        <table class="table table-sm ou-detail-table">
          <thead>
            <tr>
              <th class="text-center">#</th>
              <th>Item</th>
              <th class="text-end">Qtd</th>
              <th class="text-end">Unit.</th>
              <th class="text-end">Subtotal</th>
              <th class="text-center"></th>
            </tr>
          </thead>
          <tbody>
            ${linhasItens}
          </tbody>
          <tfoot>
            <tr class="ou-detail-total">
              <th colspan="4" class="text-end">Total</th>
              <th class="text-end">${formatarMoeda(totalPedido)}</th>
            </tr>
            ${
              pedido.pvobs
                ? `<tr><td colspan="5"><strong>Obs:</strong> ${pedido.pvobs}</td></tr>`
                : ""
            }
          </tfoot>
        </table>
      </div>
    `;

    const conteudoEl = modalEl.querySelector("#pedidoDetalheConteudo");
    if (conteudoEl) conteudoEl.innerHTML = conteudoHtml;

    // configura botões (remove listeners antigos)
    const btnConfirm = modalEl.querySelector("#btnConfirmarPedidoModal");
    const btnCancel = modalEl.querySelector("#btnCancelarPedidoModal");
    const btnEditar = modalEl.querySelector("#btnEditarPedidoModal");

    // remove handlers anteriores para evitar múltiplas chamadas
    if (btnConfirm) {
      btnConfirm.replaceWith(btnConfirm.cloneNode(true));
    }
    if (btnCancel) {
      btnCancel.replaceWith(btnCancel.cloneNode(true));
    }
    if (btnEditar) {
      btnEditar.replaceWith(btnEditar.cloneNode(true));
    }

    const newBtnConfirm = modalEl.querySelector("#btnConfirmarPedidoModal");
    const newBtnCancel = modalEl.querySelector("#btnCancelarPedidoModal");
    const newBtnEditar = modalEl.querySelector("#btnEditarPedidoModal");

    if (newBtnConfirm) {
      newBtnConfirm.addEventListener("click", async () => {
        try {
          newBtnConfirm.disabled = true;
          newBtnConfirm.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Confirmando...';

          // Pega todas as linhas de itens
          const linhas = modalEl.querySelectorAll("tbody tr");
          const itens = [];
          linhas.forEach((tr) => {
            const cellProcod = tr.querySelector("[data-procod]");
            const inputQtd = tr.querySelector(".qtd-input");

            // garante que ambos existam
            if (cellProcod && inputQtd) {
              const procod = Number(cellProcod.dataset.procod);
              const qtd = Number(inputQtd.value);
              const pviprocorid = inputQtd.dataset.pviprocorid || null;
              itens.push({ procod, qtd, pviprocorid });
            }
          });

          // Atualiza os itens, valida o estoque e confirma o pedido em uma única
          // transação. Se faltar estoque, nenhuma dessas alterações é mantida.
          await confirmarPedido(pvcod, itens);

          // Fecha o modal somente após a confirmação ter sido concluída.
          const m = bootstrap.Modal.getInstance(modalEl);
          m.hide();
          window.location.reload();
        } catch (err) {
          console.error("Erro ao confirmar via modal:", err);
          ouToast(err.message || "Erro ao confirmar pedido.", "error");
          newBtnConfirm.disabled = false;
          newBtnConfirm.innerHTML = '<i class="bi bi-check-lg me-1"></i>Confirmar';
        }
      });
    }

    // Botão Editar Pedido Aprovado: habilita/desabilita edição dos inputs de quantidade
    if (newBtnEditar) {
      let modoEdicao = false;
      newBtnEditar.addEventListener("click", async () => {
        if (!modoEdicao) {
          // Entra no modo de edição: habilita os inputs de quantidade
          modoEdicao = true;
          newBtnEditar.innerHTML = '<i class="bi bi-check-lg me-1"></i>Salvar Edição';
          newBtnEditar.classList.remove("btn-warning");
          newBtnEditar.classList.add("btn-success");
          modalEl.querySelectorAll(".qtd-input").forEach((input) => {
            input.disabled = false;
            input.classList.add("border-warning");
          });
        } else {
          // Salva as alterações
          const linhas = modalEl.querySelectorAll("tbody tr");
          const itens = [];
          linhas.forEach((tr) => {
            const cellProcod = tr.querySelector("[data-procod]");
            const inputQtd = tr.querySelector(".qtd-input");
            if (cellProcod && inputQtd) {
              const rawCor = inputQtd.dataset.pviprocorid;
              const pviprocorid = (rawCor === "" || rawCor === undefined || rawCor === "null" || rawCor === "0")
                ? null
                : Number(rawCor) || null;
              itens.push({ procod: Number(cellProcod.dataset.procod), pviqtde: Number(inputQtd.value), pviprocorid });
            }
          });

          try {
            newBtnEditar.disabled = true;
            newBtnEditar.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Salvando...';

            const resp = await fetch(`${BASE_URL}/pedidos/confirmados/${pvcod}/itens`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ itens }),
            });

            if (!resp.ok) {
              const err = await resp.json().catch(() => ({}));
              throw new Error(err.error || "Erro ao salvar edição");
            }

            ouToast("Pedido editado com sucesso!", "success");
            const m = bootstrap?.Modal?.getInstance(modalEl) || new bootstrap.Modal(modalEl);
            m.hide();
            window.location.reload();
          } catch (err) {
            console.error("Erro ao salvar edição:", err);
            ouToast(err.message || "Erro ao salvar edição do pedido.", "error");
            newBtnEditar.disabled = false;
            newBtnEditar.innerHTML = '<i class="bi bi-check-lg me-1"></i>Salvar Edição';
          }
        }
      });
    }

    if (newBtnCancel) {
      newBtnCancel.addEventListener("click", () => {
        confirmarCancelamentoPopup(
          "Tem certeza que deseja cancelar este pedido?",
          async () => {
            try {
              await cancelarPv(pvcod);
              const m =
                bootstrap?.Modal?.getInstance(modalEl) ||
                new bootstrap.Modal(modalEl);
              m.hide();
              mostrarPopupMensagem("Pedido cancelado com sucesso!", () =>
                window.location.reload()
              );
            } catch (err) {
              console.error("Erro ao cancelar via modal:", err);
              ouToast(err.message || "Erro ao cancelar pedido.", "error");
            }
          }
        );
      });
    }

    // mostra o modal (requer Bootstrap 5)
    if (window.bootstrap && window.bootstrap.Modal) {
      const modalInstance = bootstrap.Modal.getOrCreateInstance(modalEl);
      modalInstance.show();
    } else {
      // fallback simples se Bootstrap não estiver disponível
      modalEl.classList.add("show");
      modalEl.style.display = "block";
      modalEl.removeAttribute("aria-hidden");
    }
  } catch (err) {
    console.error("Erro ao abrir detalhe do pedido:", err);
    ouToast("Não foi possível carregar os detalhes do pedido.", "error");
  }
}

// cancelar item
async function cancelarItem(procod, pvcod) {
  try {
    const response = await fetch(
      `${BASE_URL}/pedidos/itens/cancelar/${pvcod}`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ procod: procod }),
      }
    );
    if (response.ok) {
      ouToast("Item cancelado com sucesso!", "success");
      location.reload();
      // Atualize a interface do usuário conforme necessário
    } else {
      ouToast("Erro ao cancelar o item.", "error");
    }
  } catch (error) {
    console.error("Erro ao cancelar o item:", error);
    ouToast("Erro ao cancelar o item.", "error");
  }
}

// cancelar Pedido
async function cancelarPv(pvcod) {
  const response = await fetch(`${BASE_URL}/v2/pedidos/cancelar/${pvcod}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ pvcod: pvcod }),
  });
  if (!response.ok) {
    throw new Error("Erro ao cancelar o Pedido.");
  }
  return response;
}

// confirmação de pedidos
async function confirmarPedido(pvcod, itens = null) {
  const response = await fetch(`${BASE_URL}/pedidos/confirmar/${pvcod}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      pvrcacod: await buscarUsuario(),
      itens,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Erro ao confirmar o pedido.");
  }

  return data;
}

async function confirmarItensPedido(pvcod, pviqtde, procod, pviprocorid) {
  try {
    const response = await fetch(
      `${BASE_URL}/pedidos/itens/confirmar/${pvcod}`,
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ pviqtde: pviqtde, procod: procod, pviprocorid }),
      }
    );
    if (response.ok) {
      //console.log("Item confirmado com sucesso!  procod:", procod);
      // alert("Pedido confirmado com sucesso!");
      // Atualize a interface do usuário conforme necessário
    } else {
      // alert("Erro ao confirmar o pedido.");
    }
  } catch (error) {
    console.error("Erro ao confirmar itens do pedido pedido:", error);
    ouToast("Erro ao confirmar itens do pedido pedido.", "error");
  }
}

async function cancelarPedido(pvcod) {
  try {
    const response = await fetch(`${BASE_URL}/pedidos/cancelar/${pvcod}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
    });
    if (response.ok) {
      // Recarrega a tabela de pedidos sem recarregar a página
      const res = await fetch(`${BASE_URL}/pedidos/listar`);
      const dados = await res.json();
      const corpoTabela = document.getElementById("corpoTabela");
      corpoTabela.innerHTML = ""; // limpa o conteúdo atual da tabela

      dados.forEach((dado) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="text-center">${dado.pvcod}</td>
          <td class="text-center">${formatarMoeda(dado.pvvl)}</td>
          <td class="text-center">
            <div class="d-flex justify-content-center align-items-center gap-2">
              <button type="button" class="btn btn-primary btn-sm" onclick="abriDetalhePedido(${
                dado.pvcod
              }, 'confirmados')">
                <i class="bi bi-search"></i>
              </button>
            </div>          
          </td>
        `;
        corpoTabela.appendChild(tr);
      });

      // Totais atualizados uma única vez após renderizar a lista (evita 4 req/pedido)
      atualizarTotaisPedidos();

      // alert("Pedido cancelado com sucesso!");
      // Atualize a interface do usuário conforme necessário
    } else {
      // alert("Erro ao cancelar o pedido.");
    }
  } catch (error) {
    console.error("Erro ao cancelar o pedido:", error);
    ouToast("Erro ao cancelar o pedido.", "error");
  }
}

// Cria overlay + popup no layout padrão do sistema
function criarPopupLayout() {
  const overlay = document.createElement("div");
  overlay.classList.add("overlay");
  overlay.style.position = "fixed";
  overlay.style.top = "0";
  overlay.style.left = "0";
  overlay.style.width = "100%";
  overlay.style.height = "100%";
  overlay.style.background = "rgba(0,0,0,0.5)";
  overlay.style.display = "flex";
  overlay.style.alignItems = "center";
  overlay.style.justifyContent = "center";
  overlay.style.zIndex = 9999;

  const popup = document.createElement("div");
  popup.classList.add("popup");
  popup.style.background = "var(--ou-surface)";
  popup.style.padding = "20px";
  popup.style.borderRadius = "8px";
  popup.style.boxShadow = "0 2px 10px rgba(0,0,0,0.2)";
  popup.style.width = "400px";
  popup.style.maxWidth = "90vw";
  popup.style.zIndex = 10000;

  overlay.appendChild(popup);
  document.body.appendChild(overlay);

  const fechar = () => {
    overlay.remove();
    popup.remove();
  };

  return { overlay, popup, fechar };
}

// Popup de confirmação de cancelamento
function confirmarCancelamentoPopup(mensagem, onConfirmar) {
  const { popup, fechar } = criarPopupLayout();

  popup.innerHTML = `
    <h4 class="mb-3"><i class="bi bi-trash me-2"></i>Cancelar Pedidos</h4>
    <p class="mb-4">${mensagem}</p>
    <div style="text-align:right; margin-top:10px;">
      <button type="button" class="btn btn-secondary me-2" id="btnCancelarPopup">Voltar</button>
      <button type="button" class="btn btn-danger" id="btnConfirmarPopup">
        <i class="bi bi-trash me-1"></i>Cancelar
      </button>
    </div>
  `;

  popup
    .querySelector("#btnCancelarPopup")
    .addEventListener("click", fechar);
  popup
    .querySelector("#btnConfirmarPopup")
    .addEventListener("click", async () => {
      fechar();
      if (typeof onConfirmar === "function") await onConfirmar();
    });
}

// Popup de mensagem no layout padrão do sistema
function mostrarPopupMensagem(mensagem, onOk) {
  const { popup, fechar } = criarPopupLayout();

  popup.innerHTML = `
    <h4 class="mb-3"><i class="bi bi-check-circle-fill me-2 text-success"></i>Sucesso</h4>
    <p class="mb-4">${mensagem}</p>
    <div style="text-align:right; margin-top:10px;">
      <button type="button" class="btn btn-success" id="btnOkPopup">OK</button>
    </div>
  `;

  popup.querySelector("#btnOkPopup").addEventListener("click", () => {
    fechar();
    if (typeof onOk === "function") onOk();
  });
}

//inicio tabela
// PEDIDOS FINALIZADOS
(function () {
  // função que faz fetch (adapte a URL / parâmetros conforme sua API)
  let confirmedRequest = 0, pendingRequest = 0;
  let appliedParams = {};
  async function fetchPedidosFinalizados(params = {}) {
    const requestId = ++confirmedRequest;
    // Exemplo: endpoint que aceita dataInicio e dataFim no formato YYYY-MM-DD
    const qs = new URLSearchParams();
    if (params.dataInicio) qs.set("dataInicio", params.dataInicio);
    if (params.dataFim) qs.set("dataFim", params.dataFim);

    // Ajuste a URL para o seu endpoint real:
    const url = `${BASE_URL}/pedidos/confirmados?` + qs.toString();

    try {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Erro ao buscar pedidos: " + res.status);
      const data = await res.json();

      // Preencher tabela - adapte conforme o formato de 'data' da sua API
      if (requestId !== confirmedRequest || !panelButton.isConnected) return;
      tabelaConfirmados.innerHTML = "";
      if (tabelaConfirmadosMobile) tabelaConfirmadosMobile.innerHTML = "";
      if (Array.isArray(data) && data.length) {
        data.forEach((dado) => {
          const tr = document.createElement("tr");
          tr.innerHTML = `
          <td class="text-center" style="color: green;">${dado.pvcod}</td>
          <td class="text-center" style="color: green;">${dado.pvcanal}</td>
          <td class="text-center" style="color: green;">${
            dado.usunome || "Sem Vendedor"
          }</td>
          <td class="text-right" style="color: green;">${formatarMoeda(
            dado.pvvl
          )}</td>
          <td class="text-center">
            <div class="d-flex justify-content-center align-items-center gap-2">
              <button type="button" class="button-color-4" onclick="abriDetalhePedido(${
                dado.pvcod
              }, 'confirmados')">
                <i class="fa-solid fa-eye"></i>
              </button>
            </div>          
          </td>
        `;
          tabelaConfirmados.appendChild(tr);
          if (tabelaConfirmadosMobile) {
            tabelaConfirmadosMobile.appendChild(
              criarCardPedidoMobile(dado, "confirmados", false)
            );
          }
        });
      } else {
        tabelaConfirmados.innerHTML =
          '<tr><td colspan="5" class="border-0"><div class="ou-empty"><span class="ou-empty__icon"><i class="bi bi-inbox"></i></span><span class="ou-empty__title">Nenhum pedido encontrado</span><span class="ou-empty__text">Ajuste o período para ver resultados.</span></div></td></tr>';
        if (tabelaConfirmadosMobile) {
          tabelaConfirmadosMobile.innerHTML = criarEstadoVazioMobile(
            "bi-inbox",
            "Nenhum pedido encontrado",
            "Ajuste o período para ver resultados."
          );
        }
      }
    } catch (err) {
      console.error(err);
      if (requestId !== confirmedRequest || !panelButton.isConnected) return;
      tabelaConfirmados.innerHTML = `<tr><td colspan="5">Erro ao carregar pedidos.</td></tr>`;
    }
  }

  // PEDIDOS PENDENTES

  // função que faz fetch (adapte a URL / parâmetros conforme sua API)
  async function fetchPedidosPendentes(params = {}, keepSelection = false) {
    const requestId = ++pendingRequest;
    // Exemplo: endpoint que aceita dataInicio e dataFim no formato YYYY-MM-DD
    const qs = new URLSearchParams();
    if (params.dataInicio) qs.set("dataInicio", params.dataInicio);
    if (params.dataFim) qs.set("dataFim", params.dataFim);

    // Ajuste a URL para o seu endpoint real:
    const url = `${BASE_URL}/pedidos/pendentes?` + qs.toString();

    try {
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error("Erro ao buscar pedidos: " + res.status);
      const data = await res.json();

      // Preencher tabela - adapte conforme o formato de 'data' da sua API
      if (requestId !== pendingRequest || !panelButton.isConnected) return;
      const selectedIds = keepSelection
        ? new Set(checkboxesSelecionaveis().filter((box) => box.checked).map((box) => box.dataset.pvcod))
        : new Set();
      tabelaPendentes.innerHTML = "";
      if (tabelaPendentesMobile) tabelaPendentesMobile.innerHTML = "";
      if (checkAllPendentes) checkAllPendentes.checked = false;
      if (Array.isArray(data) && data.length) {
        data.forEach((dado) => {
          const tr = document.createElement("tr");
          tr.innerHTML = `
          <td class="text-center">
            <input type="checkbox" class="check-pedido" data-pvcod="${
              dado.pvcod
            }" aria-label="Selecionar pedido ${dado.pvcod}" />
          </td>
          <td class="text-center">${dado.pvcod}</td>
          <td class="text-center">${dado.pvcanal}</td>
          <td class="text-center">${dado.usunome || "Sem Vendedor"}</td>
          <td class="text-center">${formatarMoeda(dado.pvvl)}</td>
          <td class="text-center">
            <div class="d-flex justify-content-center align-items-center gap-2">
              <button type="button" class="button-color-3" onclick="abriDetalhePedido(${
                dado.pvcod
              })">
                <i class="fa-solid fa-wrench"></i>
              </button>
            </div>          
          </td>
        `;
          tabelaPendentes.appendChild(tr);
          if (tabelaPendentesMobile) {
            tabelaPendentesMobile.appendChild(
              criarCardPedidoMobile(dado, "pendentes", true)
            );
          }
        });
      } else {
        tabelaPendentes.innerHTML =
          '<tr><td colspan="6" class="border-0"><div class="ou-empty"><span class="ou-empty__icon"><i class="bi bi-inbox"></i></span><span class="ou-empty__title">Nenhum pedido encontrado</span><span class="ou-empty__text">Ajuste o período para ver resultados.</span></div></td></tr>';
        if (tabelaPendentesMobile) {
          tabelaPendentesMobile.innerHTML = criarEstadoVazioMobile(
            "bi-inbox",
            "Nenhum pedido encontrado",
            "Ajuste o período para ver resultados."
          );
        }
      }
      const visibleCheckboxes = checkboxesSelecionaveis();
      for (const checkbox of visibleCheckboxes) checkbox.checked = selectedIds.has(checkbox.dataset.pvcod);
      if (checkAllPendentes) checkAllPendentes.checked = visibleCheckboxes.length > 0 && visibleCheckboxes.every((box) => box.checked);
      atualizarContadorSelecionados();
    } catch (err) {
      console.error(err);
      if (requestId !== pendingRequest || !panelButton.isConnected) return;
      tabelaPendentes.innerHTML = `<tr><td colspan="5">Erro ao carregar pedidos.</td></tr>`;
    }
  }
  //Fim tabela
  btnAplicar.addEventListener("click", () => {
    appliedParams = { dataInicio: inputInicio.value, dataFim: inputFim.value };
    fetchPedidosFinalizados(appliedParams);
    fetchPedidosPendentes(appliedParams);
  });
  btnLimpar.addEventListener("click", () => { appliedParams = {}; });

  // Selecão múltipla e cancelamento em lote de pedidos pendentes
  const checkAllPendentes = document.getElementById("checkAllPendentes");
  const btnCancelarSelecionados = document.getElementById(
    "btnCancelarSelecionados"
  );
  const contSelecionados = document.getElementById("contSelecionados");

  // Apenas os checkboxes da listagem visível (desktop OU mobile) contam,
  // evitando seleção/contagem duplicada entre as duas renderizações.
  function checkboxesSelecionaveis() {
    return Array.from(document.querySelectorAll(".check-pedido")).filter(
      (cb) => cb.offsetParent !== null
    );
  }

  function atualizarContadorSelecionados() {
    const selecionados = checkboxesSelecionaveis().filter((cb) => cb.checked);
    if (contSelecionados) contSelecionados.textContent = selecionados.length;
    if (btnCancelarSelecionados)
      btnCancelarSelecionados.disabled = selecionados.length === 0;
  }

  if (checkAllPendentes) {
    checkAllPendentes.addEventListener("change", () => {
      checkboxesSelecionaveis().forEach(
        (cb) => (cb.checked = checkAllPendentes.checked)
      );
      atualizarContadorSelecionados();
    });
  }

  if (!window.__ouPedidosDocChange) {
    window.__ouPedidosDocChange = true;
    document.addEventListener("change", (e) => {
      if (e.target.classList.contains("check-pedido"))
        atualizarContadorSelecionados();
    });
  }

  if (btnCancelarSelecionados) {
    btnCancelarSelecionados.addEventListener("click", () => {
      const selecionados = checkboxesSelecionaveis()
        .filter((cb) => cb.checked)
        .map((cb) => Number(cb.dataset.pvcod));

      if (!selecionados.length) return;

      confirmarCancelamentoPopup(
        `Tem certeza que deseja cancelar ${selecionados.length} pedido(s)?`,
        async () => {
          try {
            const response = await fetch(`${BASE_URL}/pedidos/cancelar`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ pvcods: selecionados }),
            });
            if (response.ok) {
              mostrarPopupMensagem(
                `${selecionados.length} pedido(s) cancelado(s) com sucesso!`,
                () => window.location.reload()
              );
            } else {
              ouToast("Erro ao cancelar os pedidos.", "error");
            }
          } catch (error) {
            console.error("Erro ao cancelar pedidos selecionados:", error);
            ouToast("Erro ao cancelar os pedidos.", "error");
          }
        }
      );
    });
  }

  // inicializa com últimos 7 dias (opcional). Se preferir começar com 'todos', troque para 'todos'
  select.value = "hoje";
  applyPreset("hoje");
  // e já carrega os pedidos dos últimos 7 dias automaticamente:
  btnAplicar.click();

  let updates;
  let updateTimer;
  let fallback;
  const panelButton = btnAplicar;
  function reloadCurrentOrders() {
    if (!panelButton.isConnected || updateTimer) return;
    updateTimer = setTimeout(() => {
      updateTimer = undefined;
      if (!panelButton.isConnected) return;
      fetchPedidosFinalizados(appliedParams);
      fetchPedidosPendentes(appliedParams, true);
      atualizarTotaisPedidos();
    }, 250);
  }
  function startUpdates() {
    if (fallback || !panelButton.isConnected) return;
    if (typeof EventSource !== "undefined") {
      updates = new EventSource("/pedidos/eventos");
      updates.addEventListener("pedidos", reloadCurrentOrders);
    }
    window.addEventListener("focus", reloadCurrentOrders);
    fallback = setInterval(() => {
      if (!document.hidden && (!updates || updates.readyState !== EventSource.OPEN)) reloadCurrentOrders();
    }, 30000);
  }
  function stopUpdates() {
    updates?.close();
    updates = undefined;
    clearInterval(fallback);
    fallback = undefined;
    clearTimeout(updateTimer);
    updateTimer = undefined;
    window.removeEventListener("focus", reloadCurrentOrders);
  }
  function disposeUpdates() {
    stopUpdates();
    window.removeEventListener("pagehide", stopUpdates);
    window.removeEventListener("pageshow", startUpdates);
    document.removeEventListener("turbo:before-cache", disposeUpdates);
    document.removeEventListener("turbo:before-render", disposeUpdates);
  }
  window.addEventListener("pagehide", stopUpdates);
  window.addEventListener("pageshow", startUpdates);
  document.addEventListener("turbo:before-cache", disposeUpdates);
  document.addEventListener("turbo:before-render", disposeUpdates);
  startUpdates();
})();
