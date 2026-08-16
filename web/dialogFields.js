// Shared label+input helper for the item editor dialog's category sections
// (mag/weapon/armor/unit/tool - see magEditor.js and itemDetailSections.js).
export function labeledInput(labelText, input) {
  const wrap = document.createElement("label");
  wrap.className = "dialog-field";
  const span = document.createElement("span");
  span.textContent = labelText;
  wrap.append(span, input);
  return wrap;
}

export function numberField(label, value, opts = {}) {
  const input = document.createElement("input");
  input.type = "number";
  if (opts.min !== undefined) input.min = opts.min;
  if (opts.max !== undefined) input.max = opts.max;
  if (opts.step !== undefined) input.step = opts.step;
  if (opts.title) input.title = opts.title;
  input.value = value;
  return labeledInput(label, input);
}

export function checkboxField(label, checked) {
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  const wrap = document.createElement("label");
  wrap.className = "dialog-field dialog-field-checkbox";
  const span = document.createElement("span");
  span.textContent = label;
  wrap.append(input, span);
  return wrap;
}
