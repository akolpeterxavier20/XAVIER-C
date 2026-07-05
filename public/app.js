const form = document.querySelector('#cardForm');
const formMessage = document.querySelector('#formMessage');

function setMessage(text, type = '') {
  formMessage.textContent = text;
  formMessage.className = `message ${type}`.trim();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  setMessage('Saving...');

  try {
    const response = await fetch('/api/cards', {
      method: 'POST',
      body: new FormData(form)
    });
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || 'Unable to submit card.');
    }

    form.reset();
    setMessage('Card submitted successfully.', 'success');
  } catch (error) {
    setMessage(error.message, 'error');
  }
});
