import { dateLabel, historyLimit, reactions } from './constants.mjs';
import { button, formatClock, node } from './dom.mjs';

export function createMessages({
  root,
  timeline,
  empty,
  narrow,
  touchReactions,
  signal,
  getActive,
  dm,
  broadcast,
  noteUnread,
  chime
}) {
  let openReactions;

  function showReactions(row) {
    const previous = openReactions;
    previous?.removeAttribute('data-reactions-open');
    openReactions = row === previous ? undefined : row;
    openReactions?.setAttribute('data-reactions-open', '');
  }

  root.addEventListener('click', event => {
    if (openReactions && !openReactions.contains(event.target)) showReactions();
  }, { signal });

  function append(current, row, conversation, beforeLive = false) {
    const nearEnd = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 110;
    row.dataset.conversation = conversation;
    row.hidden = current.conversation !== conversation;
    if (!row.hidden) empty.hidden = true;
    if (beforeLive) {
      const firstLive = [...timeline.querySelectorAll('[data-conversation]')].find(
        item => item.dataset.conversation === conversation && !item.dataset.earlier
      );
      if (firstLive) firstLive.before(row);
      else timeline.append(row);
    } else {
      timeline.append(row);
    }
    if (row.dataset.messageDate) {
      let previousDate;
      for (const item of timeline.children) {
        if (item.dataset.conversation !== conversation || !item.dataset.messageDate) continue;
        item.firstElementChild.hidden = item.dataset.messageDate === previousDate;
        previousDate = item.dataset.messageDate;
      }
    }
    if (nearEnd && !row.hidden) timeline.scrollTop = timeline.scrollHeight;
  }

  function ensureEarlierDivider(current, conversation, sharerName) {
    if (current.historyDividers.has(conversation)) return;
    current.historyDividers.add(conversation);
    const divider = node('div', 'relay-chat-divider');
    divider.dataset.earlier = 'true';
    const label = sharerName ? `Earlier messages · Shared by ${sharerName}` : 'Earlier messages';
    divider.append(node('span', '', label));
    append(current, divider, conversation, true);
  }

  function messageRow(name, isOwn, timestamp) {
    const row = node('article', isOwn ? 'relay-chat-message relay-chat-own' : 'relay-chat-message');
    const author = node('div', 'relay-chat-message-meta');
    const clock = formatClock(timestamp);
    const time = node('time', '', clock.label);
    time.dateTime = clock.iso;
    author.append(node('b', '', name), time);
    const date = dateLabel.format(new Date(clock.iso));
    row.dataset.messageDate = date;
    const divider = node('div', 'relay-chat-divider relay-chat-date', date);
    row.append(divider, author);
    return row;
  }

  function recordPublicHistory(current, entry) {
    if (current.seenHistoryIds.has(entry.id)) return;
    current.seenHistoryIds.add(entry.id);
    current.publicHistory.push(entry);
    if (current.publicHistory.length > historyLimit) {
      const removed = current.publicHistory.shift();
      current.seenHistoryIds.delete(removed.id);
    }
  }

  function updateReaction(current, { author, id, index, selected }, reactor) {
    if (typeof author !== 'string' || typeof id !== 'string' || !Number.isInteger(index) ||
        index < 0 || index >= reactions.length || typeof selected !== 'boolean') return;
    const message = current.messages.get(id);
    if (!message || message.author !== author) return;
    if (message.conversation === 'direct' && reactor !== current.transport?.id && reactor !== current.directPeer) return;
    if (message.conversation.startsWith('dm/') && reactor !== current.transport?.id &&
        message.conversation !== dm(reactor)) return;
    const votes = message.votes[index];
    if (selected) votes.add(reactor);
    else votes.delete(reactor);
    const pressed = String(votes.has(current.transport?.id));
    message.buttons[index].setAttribute('aria-pressed', pressed);
    let pill = message.counted.get(index);
    if (!pill && votes.size) {
      const [emoji, label] = reactions[index];
      pill = button(emoji);
      pill.setAttribute('aria-label', label);
      pill.addEventListener('click', () => message.toggleReaction(index));
      message.counted.set(index, pill);
      message.pills.append(pill);
    }
    if (!pill) return;
    pill.textContent = `${reactions[index][0]} ${votes.size}`;
    pill.hidden = !votes.size;
    pill.setAttribute('aria-pressed', pressed);
  }

  function addMessage(current, author, id, text, conversation, options = {}) {
    const { earlier = false, authorName = '', sharerName = '', timestamp = Date.now() } = options;
    if (current.seenMessageIds.has(id)) return;
    current.seenMessageIds.add(id);
    const isOwn = !earlier && author === current.transport?.id;
    const resolvedName = isOwn
      ? current.name
      : current.peers.get(author)?.name || authorName || current.names.get(author) || 'Guest';
    if (earlier) ensureEarlierDivider(current, conversation, sharerName);
    const row = messageRow(resolvedName, isOwn, timestamp);
    if (earlier) {
      row.classList.add('relay-chat-message-earlier');
      row.dataset.earlier = 'true';
    }
    row.append(node('p', 'relay-chat-body', text));
    row.tabIndex = 0;
    row.addEventListener('click', event => {
      if ((narrow.matches || touchReactions.matches) && !event.target.closest('button')) showReactions(row);
    });
    const pills = node('div', 'relay-chat-reactions');
    const pad = node('div', 'relay-chat-reaction-pad');
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', 'Add a reaction');
    const votes = reactions.map(() => new Set());
    function toggleReaction(index) {
      if (current !== getActive() || !current.transport) return;
      const self = current.transport.id;
      const selected = !votes[index].has(self);
      const packet = { kind: 'reaction', author, id, index, selected };
      updateReaction(current, packet, self);
      const target = conversation === 'direct'
        ? current.directPeer
        : (conversation.startsWith('dm/') ? conversation.slice(3) : undefined);
      if (!target || current.peers.has(target)) {
        broadcast(current, { ...packet, ...(target && { to: target }) }, target);
      }
    }
    const buttons = reactions.map(([emoji, label], index) => {
      const element = button(emoji);
      element.setAttribute('aria-label', label);
      element.setAttribute('aria-pressed', 'false');
      element.addEventListener('click', () => toggleReaction(index));
      pad.append(element);
      return element;
    });
    row.append(pills, pad);
    current.messages.set(id, { author, votes, buttons, pills, counted: new Map(), toggleReaction, row, conversation });
    if (current.messages.size > 300) {
      const oldest = current.messages.keys().next().value;
      current.messages.get(oldest).row.remove();
      current.messages.delete(oldest);
    }
    append(current, row, conversation, earlier);
    if (!isOwn && !earlier) {
      noteUnread(current, conversation);
      chime();
    }
  }

  return {
    append,
    ensureEarlierDivider,
    messageRow,
    showReactions,
    recordPublicHistory,
    addMessage,
    updateReaction
  };
}
