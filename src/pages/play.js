import { supabase } from '../supabase.js';
import { getGameBaseUrl, getGamePublicUrl, fetchAndPrepareHTML } from '../utils/gameHtml.js';
import { isExpired, formatExpiresDate } from '../utils/retention.js';
import { downloadFolderAsZip } from '../utils/zipDownload.js';
import {
  formatLikeCount,
  hasLikedGame,
  toggleGameLike,
} from '../utils/gameLikes.js';

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function getFullscreenElement() {
  return document.fullscreenElement
    || document.webkitFullscreenElement
    || document.msFullscreenElement
    || null;
}

function getFullscreenRequest(el) {
  if (typeof el.requestFullscreen === 'function') return el.requestFullscreen.bind(el);
  if (typeof el.webkitRequestFullscreen === 'function') return el.webkitRequestFullscreen.bind(el);
  if (typeof el.msRequestFullscreen === 'function') return el.msRequestFullscreen.bind(el);
  return null;
}

function isNativeFullscreenEnabled() {
  if (document.fullscreenEnabled === false) return false;
  if (document.webkitFullscreenEnabled === false) return false;
  // iPhone Safari: element Fullscreen API is unavailable (video-only).
  if (/iPhone|iPod/i.test(navigator.userAgent || '')) return false;
  return Boolean(
    document.fullscreenEnabled
    || document.webkitFullscreenEnabled
    || getFullscreenRequest(document.createElement('div'))
  );
}

async function requestFullscreen(el) {
  const request = getFullscreenRequest(el);
  if (!request) throw new Error('fullscreen unsupported');
  return request();
}

async function exitFullscreen() {
  if (document.exitFullscreen) return document.exitFullscreen();
  if (document.webkitExitFullscreen) return document.webkitExitFullscreen();
  if (document.msExitFullscreen) return document.msExitFullscreen();
}

export function renderPlay(container, params) {
  let disposed = false, timer;
  container.innerHTML = `<div class="gallery-shell"><a class="gallery-back" href="#/">← みんなのギャラリー</a><section id="play-container" class="gallery-play"><p role="status">ゲームをよみこみ中…</p></section></div>`;
  const panel = container.querySelector('#play-container');
  const unavailable = () => {
    panel.innerHTML = `<div class="gallery-empty"><h1>この作品は公開されていません</h1><p>公開期間が終了したか、作品が見つかりませんでした。</p><p>保存した作品フォルダがあれば、おうちで引き続き遊べます。</p><a href="#/">公開中の作品を見る →</a></div>`;
  };
  async function load() {
    try {
      const { data: game, error } = await supabase.from('games').select('*').eq('id', params.id).eq('is_published',true).maybeSingle();
      if (disposed) return;
      if (error) throw error;
      if (!game || isExpired(game.expires_at)) { unavailable(); return; }
      const portrait = game.genre_id === 'puzzle' || game.genre_id === 'shooting';
      const stageClass = portrait ? 'gallery-play-stage--portrait' : 'gallery-play-stage--landscape';
      const playHint = portrait
        ? 'スマホのたて画面向けのゲームです。画面のボタンをタップして遊ぼう。'
        : 'スマホの横画面向けのゲームです。端末を横向きにして、画面のボタンをタップして遊ぼう。';
      const liked = hasLikedGame(game.id);
      panel.innerHTML = `<header class="gallery-play-header"><h1>${escape(game.title)}</h1>
          <div class="gallery-play-header-actions">
            <button type="button" class="gallery-like-btn${liked ? ' is-liked' : ''}" id="play-like-btn" aria-pressed="${liked ? 'true' : 'false'}">
              <span class="gallery-like-icon" aria-hidden="true">${liked ? '♥' : '♡'}</span>
              <span class="gallery-like-label">${liked ? 'いいね済' : 'いいね！'}</span>
              <span class="gallery-like-count" data-like-count>${formatLikeCount(game.like_count)}</span>
            </button>
            <button class="gallery-button" id="fullscreen-btn" type="button">大きな画面であそぶ</button>
          </div>
        </header>
        <div class="gallery-save"><div><strong>${game.expires_at ? `${escape(formatExpiresDate(game.expires_at))}（日本時間）まで公開` : '公開中の作品'}</strong><p>作品フォルダを保存すると、公開終了後も手元に残せます。</p></div><button class="gallery-button gallery-button-primary" id="download-game-zip">作品をダウンロード（ZIP）</button></div>
        <p class="gallery-download-status" role="status"></p><p class="gallery-play-hint">${playHint}</p>
        <div class="gallery-play-stage ${stageClass}" id="game-stage">
          <button type="button" class="gallery-fs-exit" id="fs-exit-btn" hidden>全画面をやめる</button>
          <iframe id="game-frame" class="play-frame" sandbox="allow-scripts allow-modals allow-pointer-lock" allow="fullscreen; autoplay; gamepad" allowfullscreen title="${escape(game.title)}"></iframe>
        </div>`;
      const frame = panel.querySelector('#game-frame');
      const stage = panel.querySelector('#game-stage');
      const status = panel.querySelector('.gallery-download-status');
      const button = panel.querySelector('#download-game-zip');
      const fsBtn = panel.querySelector('#fullscreen-btn');
      const fsExit = panel.querySelector('#fs-exit-btn');
      const likeBtn = panel.querySelector('#play-like-btn');

      const syncFsUi = () => {
        const active = getFullscreenElement() === stage || stage.classList.contains('is-expanded');
        fsBtn.textContent = active ? '小さい画面にもどる' : '大きな画面であそぶ';
        fsExit.hidden = !active;
      };

      const stageHomeParent = stage.parentElement;
      const stageHomeNext = stage.nextSibling;

      const enterExpandedFallback = () => {
        if (stage.parentElement !== document.body) {
          document.body.appendChild(stage);
        }
        stage.classList.add('is-expanded');
        document.body.classList.add('gallery-fs-lock');
        syncFsUi();
      };

      const leaveExpandedFallback = () => {
        stage.classList.remove('is-expanded');
        document.body.classList.remove('gallery-fs-lock');
        if (stageHomeParent && stage.parentElement !== stageHomeParent) {
          stageHomeParent.insertBefore(stage, stageHomeNext);
        }
        syncFsUi();
      };

      const checkPeriod = () => {
        if (!isExpired(game.expires_at)) return true;
        clearInterval(timer);
        leaveExpandedFallback();
        if (getFullscreenElement() === stage) {
          exitFullscreen().catch(() => {});
        }
        unavailable();
        return false;
      };
      if (game.expires_at) timer = setInterval(checkPeriod, 1000);

      const toggleFullscreen = async () => {
        status.textContent = '';
        if (getFullscreenElement() === stage) {
          try { await exitFullscreen(); } catch { /* ignore */ }
          leaveExpandedFallback();
          return;
        }
        if (stage.classList.contains('is-expanded')) {
          leaveExpandedFallback();
          return;
        }

        // iPhone など Fullscreen API 非対応端末は、最初から画面いっぱいに広げる
        if (!isNativeFullscreenEnabled()) {
          enterExpandedFallback();
          return;
        }

        try {
          await requestFullscreen(stage);
          // 成功したつもりでも実際に全画面になっていない場合がある
          if (getFullscreenElement() !== stage) {
            enterExpandedFallback();
          } else {
            syncFsUi();
          }
        } catch (err) {
          console.warn('Fullscreen API unavailable, using expanded view', err);
          enterExpandedFallback();
        }
      };

      const onFsChange = () => {
        if (getFullscreenElement() !== stage) {
          // keep expanded class only if intentionally used
        }
        syncFsUi();
      };
      document.addEventListener('fullscreenchange', onFsChange);
      document.addEventListener('webkitfullscreenchange', onFsChange);

      fsBtn.addEventListener('click', toggleFullscreen);
      fsExit.addEventListener('click', async () => {
        if (getFullscreenElement()) {
          try { await exitFullscreen(); } catch { /* ignore */ }
        }
        leaveExpandedFallback();
      });

      likeBtn.addEventListener('click', async () => {
        if (likeBtn.disabled) return;
        likeBtn.disabled = true;
        try {
          const { likeCount, liked: nextLiked } = await toggleGameLike(game.id);
          likeBtn.classList.toggle('is-liked', nextLiked);
          likeBtn.setAttribute('aria-pressed', nextLiked ? 'true' : 'false');
          likeBtn.querySelector('.gallery-like-icon').textContent = nextLiked ? '♥' : '♡';
          likeBtn.querySelector('.gallery-like-label').textContent = nextLiked ? 'いいね済' : 'いいね！';
          likeBtn.querySelector('[data-like-count]').textContent = formatLikeCount(likeCount);
        } catch (error) {
          console.error(error);
          status.textContent = /toggle_game_like|PGRST|404/i.test(String(error.message || error))
            ? 'いいね機能の準備中です。スタッフに声をかけてね。'
            : 'いいねできませんでした。もう一度試してね。';
        } finally {
          likeBtn.disabled = false;
        }
      });

      button.addEventListener('click', async () => {
        if (!checkPeriod()) return;
        button.disabled = true; status.textContent = '作品をまとめています。そのままお待ちください。';
        try {
          const { data: fresh, error: freshError } = await supabase.from('games').select('id, expires_at').eq('id', game.id).eq('is_published', true).maybeSingle();
          if (freshError) throw new Error('公開情報を確認できませんでした。もう一度試してください。');
          if (!fresh || isExpired(fresh.expires_at)) { unavailable(); return; }
          await downloadFolderAsZip(game.storage_path, game.title, { expiresAt: fresh.expires_at });
          status.textContent = 'ダウンロードを開始しました。PCのダウンロードフォルダを確認してください。';
        } catch (downloadError) {
          status.textContent = downloadError.message || 'ダウンロードできませんでした。もう一度試してください。';
        } finally {
          button.disabled = false;
        }
      });

      const html = await fetchAndPrepareHTML(getGamePublicUrl(game.storage_path, game.entry_file), getGameBaseUrl(game.storage_path));
      if (disposed || !checkPeriod()) return;
      if (html) frame.srcdoc = html;
      else { frame.remove(); status.textContent = 'ゲームを読み込めませんでした。作品のダウンロードは上のボタンから試せます。'; }

      // Cleanup listeners when navigating away is handled via disposed flag + page remount;
      // still remove document listeners when this render is disposed.
      const prevCleanup = container.__playCleanup;
      container.__playCleanup = () => {
        document.removeEventListener('fullscreenchange', onFsChange);
        document.removeEventListener('webkitfullscreenchange', onFsChange);
        document.body.classList.remove('gallery-fs-lock');
        stage.classList.remove('is-expanded');
        if (stageHomeParent && stage.parentElement !== stageHomeParent) {
          stageHomeParent.insertBefore(stage, stageHomeNext);
        }
        if (getFullscreenElement() === stage) {
          exitFullscreen().catch(() => {});
        }
      };
      prevCleanup?.();
    } catch (error) {
      if (disposed) return;
      panel.innerHTML = '<div class="gallery-empty"><h1>読み込みできませんでした</h1><p>通信を確認して、もう一度試してください。</p><button class="gallery-button" id="play-retry">もう一度よみこむ</button></div>';
      panel.querySelector('#play-retry').onclick = load;
    }
  }
  load();
  return () => {
    disposed = true;
    clearInterval(timer);
    container.__playCleanup?.();
    container.__playCleanup = null;
  };
}
