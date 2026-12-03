const root = document.documentElement
try {
  root.dataset.theme = localStorage.getItem('synq.theme') === 'dark' ? 'dark' : 'light'
} catch {
  root.dataset.theme = 'light'
}

document.addEventListener('DOMContentLoaded', () => {
  const button = document.querySelector('.info-theme-toggle')
  if (!button) return

  function updateButton() {
    const dark = root.dataset.theme === 'dark'
    const label = dark ? 'Light mode' : 'Dark mode'
    button.textContent = dark ? '☀' : '☾'
    button.title = label
    button.setAttribute('aria-label', label)
  }

  updateButton()
  button.hidden = false
  button.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
    try { localStorage.setItem('synq.theme', root.dataset.theme) } catch { /* Apply the preference for this page. */ }
    updateButton()
  })
})
