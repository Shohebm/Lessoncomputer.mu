// Revision notes are view-only. This makes Print and "Save as PDF" produce a single line of text
// instead of the notes. Browsers give websites no way to block screenshots, hence the notice.
export const NOTES_NOTICE = 'View only: printing, saving and screenshots of these notes are not allowed.'

export const NOTES_PRINT_BLOCK_CSS =
  '@media print { body { display: none !important; } html::before { content: "Printing is not allowed for these revision notes."; display: block; padding: 2rem; font: 16px sans-serif; color: #000; } }'
