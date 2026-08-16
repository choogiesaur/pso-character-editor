// A modal sheet for editing a mag's stats (DEF/POW/DEX/MIND/synchro/IQ/
// color/photon blasts). Mags are the one item category with a byte format
// well-understood enough to expose as real controls rather than read-only
// hex - see src/magStats.js for the format details and where they came
// from.

// pb_num 0-5 -> name, in the order newserv's mag_photon_blast_for_slot uses.
// Cross-checked two independent community sources against each other and
// against the bit layout already reverse-engineered from newserv's C++
// source (center/right/left occupy the same bit positions both describe),
// which is why this is trusted enough to label the dropdown rather than
// just show "#0".."#5".
const PHOTON_BLAST_NAMES = ["Farlla", "Estlla", "Golla", "Pilla", "Leilla", "Mylla & Youlla"];

function pbOptions(select, excludeValues, currentValue) {
  select.innerHTML = "";
  const noneOpt = document.createElement("option");
  noneOpt.value = "";
  noneOpt.textContent = "None";
  select.appendChild(noneOpt);
  for (let i = 0; i < 6; i++) {
    if (excludeValues.includes(i) && i !== currentValue) continue;
    const opt = document.createElement("option");
    opt.value = String(i);
    opt.textContent = PHOTON_BLAST_NAMES[i];
    select.appendChild(opt);
  }
  select.value = currentValue === null || currentValue === undefined ? "" : String(currentValue);
}

function labeledInput(labelText, input) {
  const wrap = document.createElement("label");
  wrap.className = "mag-field";
  const span = document.createElement("span");
  span.textContent = labelText;
  wrap.append(span, input);
  return wrap;
}

export function openMagEditor(mag, onSaved) {
  const dialog = document.createElement("dialog");
  dialog.className = "mag-dialog";

  const form = document.createElement("form");
  form.method = "dialog";

  const h2 = document.createElement("h2");
  h2.textContent = "Edit mag";
  form.appendChild(h2);

  const statsGrid = document.createElement("div");
  statsGrid.className = "field-grid";

  const defInput = document.createElement("input");
  defInput.type = "number";
  defInput.min = 0;
  defInput.max = 200;
  defInput.step = 0.01;
  defInput.value = (mag.defRaw / 100).toFixed(2);

  const powInput = document.createElement("input");
  powInput.type = "number";
  powInput.min = 0;
  powInput.max = 200;
  powInput.step = 0.01;
  powInput.value = (mag.powRaw / 100).toFixed(2);

  const dexInput = document.createElement("input");
  dexInput.type = "number";
  dexInput.min = 0;
  dexInput.max = 200;
  dexInput.step = 0.01;
  dexInput.value = (mag.dexRaw / 100).toFixed(2);

  const mindInput = document.createElement("input");
  mindInput.type = "number";
  mindInput.min = 0;
  mindInput.max = 200;
  mindInput.step = 0.01;
  mindInput.value = (mag.mindRaw / 100).toFixed(2);

  const levelDisplay = document.createElement("span");
  levelDisplay.className = "mag-level-display";

  function currentLevel() {
    return (
      Math.floor(Number(defInput.value) || 0) +
      Math.floor(Number(powInput.value) || 0) +
      Math.floor(Number(dexInput.value) || 0) +
      Math.floor(Number(mindInput.value) || 0)
    );
  }
  function refreshLevel() {
    const level = currentLevel();
    levelDisplay.textContent = `Level: ${level} / 200`;
    levelDisplay.classList.toggle("over-cap", level > 200);
    if (level > 200) {
      levelDisplay.textContent += " — over the normal cap; the stored level byte will be clamped to 200, but the individual stats above won't be";
    }
  }
  for (const input of [defInput, powInput, dexInput, mindInput]) {
    input.addEventListener("input", refreshLevel);
  }
  refreshLevel();

  statsGrid.append(
    labeledInput("DEF", defInput),
    labeledInput("POW", powInput),
    labeledInput("DEX", dexInput),
    labeledInput("MIND", mindInput)
  );
  form.appendChild(statsGrid);
  form.appendChild(levelDisplay);

  const otherGrid = document.createElement("div");
  otherGrid.className = "field-grid";

  const synchroInput = document.createElement("input");
  synchroInput.type = "number";
  synchroInput.min = 0;
  synchroInput.max = 255;
  synchroInput.value = mag.synchro;

  const iqInput = document.createElement("input");
  iqInput.type = "number";
  iqInput.min = 0;
  iqInput.max = 200;
  iqInput.value = mag.iq;

  const colorInput = document.createElement("input");
  colorInput.type = "number";
  colorInput.min = 0;
  colorInput.max = 255;
  colorInput.value = mag.color;
  colorInput.title = "Mag color index - there's no confirmed name list for these, just the raw palette number the game uses.";

  otherGrid.append(labeledInput("Synchro %", synchroInput), labeledInput("IQ", iqInput), labeledInput("Color #", colorInput));
  form.appendChild(otherGrid);

  const pbFieldset = document.createElement("fieldset");
  const pbLegend = document.createElement("legend");
  pbLegend.textContent = "Photon blasts";
  pbFieldset.appendChild(pbLegend);
  const pbHint = document.createElement("p");
  pbHint.className = "hint";
  pbHint.textContent = "Slots fill in order - the 2nd can only be set if the 1st is, and likewise for the 3rd.";
  pbFieldset.appendChild(pbHint);

  const [initCenter, initRight, initLeft] = mag.photonBlasts;
  const pb1 = document.createElement("select");
  const pb2 = document.createElement("select");
  const pb3 = document.createElement("select");

  function refreshPbOptions() {
    const v1 = pb1.value === "" ? null : Number(pb1.value);
    const v2 = pb2.value === "" ? null : Number(pb2.value);
    pbOptions(pb1, [], v1);
    pbOptions(pb2, v1 === null ? [0, 1, 2, 3, 4, 5] : [v1], v2);
    pb2.disabled = v1 === null;
    const v2Resolved = pb2.disabled ? null : v2;
    pbOptions(pb3, v2Resolved === null ? [0, 1, 2, 3, 4, 5] : [v1, v2Resolved], pb3.value === "" ? null : Number(pb3.value));
    pb3.disabled = v2Resolved === null;
  }

  pbOptions(pb1, [], initCenter);
  pbOptions(pb2, initCenter === null ? [0, 1, 2, 3, 4, 5] : [initCenter], initRight);
  pb2.disabled = initCenter === null;
  pbOptions(pb3, initRight === null ? [0, 1, 2, 3, 4, 5] : [initCenter, initRight], initLeft);
  pb3.disabled = initRight === null;

  pb1.addEventListener("change", () => {
    pb2.value = "";
    pb3.value = "";
    refreshPbOptions();
  });
  pb2.addEventListener("change", () => {
    pb3.value = "";
    refreshPbOptions();
  });

  const pbGrid = document.createElement("div");
  pbGrid.className = "field-grid";
  pbGrid.append(labeledInput("1st", pb1), labeledInput("2nd", pb2), labeledInput("3rd", pb3));
  pbFieldset.appendChild(pbGrid);
  form.appendChild(pbFieldset);

  const buttonRow = document.createElement("div");
  buttonRow.className = "mag-dialog-buttons";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "secondary";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => dialog.close());
  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.textContent = "Save";
  buttonRow.append(cancelBtn, saveBtn);
  form.appendChild(buttonRow);

  const errorEl = document.createElement("p");
  errorEl.className = "error";
  form.appendChild(errorEl);

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    try {
      mag.defRaw = Math.round(Number(defInput.value) * 100);
      mag.powRaw = Math.round(Number(powInput.value) * 100);
      mag.dexRaw = Math.round(Number(dexInput.value) * 100);
      mag.mindRaw = Math.round(Number(mindInput.value) * 100);
      mag.syncLevelByte();
      mag.synchro = Number(synchroInput.value);
      mag.iq = Number(iqInput.value);
      mag.color = Number(colorInput.value);
      mag.setPhotonBlasts(
        pb1.value === "" ? null : Number(pb1.value),
        pb2.disabled || pb2.value === "" ? null : Number(pb2.value),
        pb3.disabled || pb3.value === "" ? null : Number(pb3.value)
      );
    } catch (err) {
      errorEl.textContent = err.message;
      return;
    }
    dialog.close();
    onSaved();
  });

  dialog.addEventListener("close", () => dialog.remove());

  dialog.appendChild(form);
  document.body.appendChild(dialog);
  dialog.showModal();
}
