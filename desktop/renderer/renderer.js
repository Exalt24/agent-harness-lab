// LIFESPAN: permanent
// Page logic: three buttons, a status badge and the event log. State comes from the main process.
(() => {
  const api = window.agentConsole;
  const $ = (id) => document.getElementById(id);
  const labels = {
    idle: "Idle",
    running: "Running",
    awaiting_approval: "Waiting for approval",
    done: "Done",
    failed: "Failed",
    stopped: "Stopped",
  };

  function setState(state) {
    const badge = $("status");
    badge.dataset.status = state.status;
    badge.textContent = labels[state.status] || state.status;
    const live = state.status === "running" || state.status === "awaiting_approval";
    $("start").disabled = live;
    $("approve").disabled = state.status !== "awaiting_approval";
    $("stop").disabled = !live;
    const card = $("approval");
    card.hidden = state.status !== "awaiting_approval";
    if (state.pending) {
      const args = Object.entries(state.pending.args)
        .map(([k, v]) => k + " = " + String(v))
        .join(", ");
      $("approval-text").textContent = "The agent wants to run " + state.pending.tool + " (" + args + ").";
    }
  }

  function addEvent(event) {
    if (event.seq === 0) {
      $("log").textContent = "";
      $("answer-panel").hidden = true;
    }
    const li = document.createElement("li");
    li.dataset.kind = event.kind;
    const num = document.createElement("span");
    num.className = "seq";
    num.textContent = String(event.seq + 1).padStart(2, "0");
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = event.kind.replace(/_/g, " ");
    const text = document.createElement("span");
    text.className = "text";
    text.textContent = event.text;
    li.append(num, kind, text);
    $("log").append(li);
    li.scrollIntoView({ block: "end" });
    if (event.kind === "answer") {
      $("answer").textContent = event.text;
      $("answer-panel").hidden = false;
    }
  }

  $("start").addEventListener("click", () => api.start());
  $("approve").addEventListener("click", () => api.approve());
  $("stop").addEventListener("click", () => api.stop());
  api.onEvent(addEvent);
  api.onState(setState);
  setState({ status: "idle", pending: null });
})();
