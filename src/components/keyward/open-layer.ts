/**
 * Whether a select's list, a dialog or an alert dialog is open, which Escape closes before it goes
 * back. Base UI keeps a closed select's list mounted once its trigger has had the focus, so only
 * layers marked open count.
 */
export function hasOpenPopupLayer(): boolean {
  return (
    document.querySelector(
      "dialog[open], [data-slot='dropdown-menu-content'][data-open], [data-slot='select-content'][data-open], [data-slot='dialog-content'][data-open], [data-slot='alert-dialog-content'][data-open]",
    ) !== null
  )
}
