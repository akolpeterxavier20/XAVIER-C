const cardsGrid = document.querySelector('#cardsGrid');
const emptyState = document.querySelector('#emptyState');
const refreshButton = document.querySelector('#refreshButton');

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(`${value}Z`));
}

function renderCards(cards) {
  cardsGrid.innerHTML = '';
  emptyState.hidden = cards.length > 0;

  for (const card of cards) {
    const article = document.createElement('article');
    article.className = 'person-card';

    const photo = document.createElement('img');
    photo.src = card.photoPath;
    photo.alt = card.name;

    const content = document.createElement('div');
    const name = document.createElement('h3');
    name.textContent = card.name;
    const phone = document.createElement('p');
    phone.textContent = card.phone;
    const createdAt = document.createElement('time');
    createdAt.dateTime = card.createdAt;
    createdAt.textContent = formatDate(card.createdAt);

    content.append(name, phone, createdAt);
    article.append(photo, content);
    cardsGrid.append(article);
  }
}

async function loadCards() {
  const response = await fetch('/api/cards');
  if (!response.ok) {
    throw new Error('Unable to load dashboard details.');
  }
  renderCards(await response.json());
}

refreshButton.addEventListener('click', async () => {
  refreshButton.disabled = true;
  try {
    await loadCards();
  } finally {
    refreshButton.disabled = false;
  }
});

loadCards().catch((error) => {
  emptyState.hidden = false;
  emptyState.textContent = error.message;
});
