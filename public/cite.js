// Copy a story's citation: the button shows once this script runs; without it the text can be selected.
for (const button of document.querySelectorAll("[data-cite]")) {
  const text = button.closest(".cite")?.querySelector("[data-cite-text]")?.textContent ?? "";
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select the text to copy it";
    }
    setTimeout(() => { button.textContent = "Copy citation"; }, 2500);
  });
}
