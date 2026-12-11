// Switching the active support plane swaps the two independent clearances:
// the selected plane becomes the zero/near datum while the other clearance is
// carried across as the object's height or front offset.
export function swapDatumOffsetInputs(vpInput, hpInput) {
  if (!vpInput || !hpInput || !("value" in vpInput) || !("value" in hpInput)) {
    throw new TypeError("Both VP and HP distance inputs are required.");
  }

  const previousVP = vpInput.value;
  vpInput.value = hpInput.value;
  hpInput.value = previousVP;
}
