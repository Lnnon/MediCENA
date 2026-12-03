export default function RequestListPagination({ currentPage, pageCount, onPageChange }) {
  const pages = Array.from({ length: pageCount }, (_, index) => index)
    .filter((index) => index === 0 || index === pageCount - 1 || Math.abs(index - currentPage) <= 1)

  return (
    <footer className="pharma-request-pagination">
      <button type="button" disabled={!currentPage} onClick={() => onPageChange(currentPage - 1)}>← Previous</button>
      <nav aria-label="Medicine request pages">
        {pages.map((index, position) => (
          <span key={index}>
            {position > 0 && index - pages[position - 1] > 1 && <span aria-hidden="true">…</span>}
            <button type="button" aria-label={`Page ${index + 1}`} aria-current={index === currentPage ? 'page' : undefined} onClick={() => onPageChange(index)}>
              {index + 1}
            </button>
          </span>
        ))}
      </nav>
      <button type="button" disabled={currentPage >= pageCount - 1} onClick={() => onPageChange(currentPage + 1)}>Next →</button>
    </footer>
  )
}
