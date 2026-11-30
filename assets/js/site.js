const siteRoot = document.documentElement;
const messages = siteRoot.lang === 'en' ? {
  darkTheme: 'Switch to dark theme',
  lightTheme: 'Switch to light theme',
  resumePreview: 'Resume demo',
  pausePreview: 'Pause demo',
  copy: 'Copy',
  copied: 'Copied',
  selectedPrompt: 'Prompt selected. Copy it manually.',
  copyManually: 'Copy manually',
} : {
  darkTheme: '切换到深色主题',
  lightTheme: '切换到浅色主题',
  resumePreview: '继续演示',
  pausePreview: '暂停演示',
  copy: '复制',
  copied: '已复制',
  selectedPrompt: '已选中提问，可手动复制',
  copyManually: '请手动复制',
};

const languageToggle = document.querySelector('[data-language-switch]');
if (languageToggle) {
  const alternatePath = languageToggle.getAttribute('href');

  function syncLanguageLink() {
    languageToggle.href = alternatePath + window.location.search + window.location.hash;
  }

  syncLanguageLink();
  window.addEventListener('hashchange', syncLanguageLink);
  window.addEventListener('pageshow', syncLanguageLink);
}

const themeToggle = document.querySelector('.theme-toggle');

if (themeToggle) {
  const themeKey = 'warrenq-site-theme';
  const themeColor = document.querySelector('meta[name="theme-color"]');

  function applyTheme(theme) {
    const isLight = theme === 'light';
    siteRoot.dataset.theme = isLight ? 'light' : 'dark';
    themeToggle.setAttribute('aria-pressed', String(isLight));
    themeToggle.title = isLight ? messages.darkTheme : messages.lightTheme;
    themeColor.content = getComputedStyle(siteRoot).getPropertyValue('--bg').trim();
  }

  themeToggle.addEventListener('click', () => {
    const theme = siteRoot.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(theme);
    try { localStorage.setItem(themeKey, theme); } catch {}
  });

  window.addEventListener('storage', (event) => {
    if (event.storageArea === localStorage && (event.key === themeKey || event.key === null)) {
      applyTheme(event.newValue);
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      try { applyTheme(localStorage.getItem(themeKey)); } catch {}
    }
  });

  applyTheme(siteRoot.dataset.theme);
  themeToggle.hidden = false;
}

for (const link of document.querySelectorAll('a[data-repository]')) {
  const destination = new URL(link.href);
  if ((destination.protocol === 'https:' || destination.protocol === 'http:') &&
      destination.origin !== window.location.origin) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
}

const topnav = document.querySelector('.topnav');

if (topnav) {
  const menuToggle = topnav.querySelector('.nav-toggle');
  const docsMenu = topnav.querySelector('.nav-docs');
  const mobileNav = window.matchMedia('(max-width: 62rem)');

  function closeNavigation() {
    menuToggle.setAttribute('aria-expanded', 'false');
    docsMenu.open = false;
  }

  menuToggle.addEventListener('click', () => {
    if (menuToggle.getAttribute('aria-expanded') === 'true') {
      closeNavigation();
    } else {
      menuToggle.setAttribute('aria-expanded', 'true');
    }
  });

  topnav.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (docsMenu.open && docsMenu.contains(event.target)) {
      event.preventDefault();
      docsMenu.open = false;
      docsMenu.querySelector('summary').focus();
    } else if (menuToggle.getAttribute('aria-expanded') === 'true') {
      event.preventDefault();
      closeNavigation();
      menuToggle.focus();
    }
  });

  document.addEventListener('click', (event) => {
    if (!topnav.contains(event.target)) {
      closeNavigation();
    } else if (mobileNav.matches && event.target.closest('.nav-links a')) {
      closeNavigation();
    } else if (!docsMenu.contains(event.target)) {
      docsMenu.open = false;
    }
  });

  mobileNav.addEventListener('change', closeNavigation);
}

const docSidebar = document.querySelector('.doc-sidebar');

if (docSidebar) {
  const header = document.querySelector('.site-header');
  const chapters = [...docSidebar.querySelectorAll('a[href^="#"]')].map((link) => ({
    link,
    section: document.getElementById(link.hash.slice(1)),
  }));
  let activeLink;
  let selectedAtScrollY;
  let chapterFrame = 0;

  function setActiveChapter(link) {
    if (link === activeLink) return;
    activeLink?.removeAttribute('aria-current');
    link.setAttribute('aria-current', 'location');
    activeLink = link;
  }

  function updateActiveChapter() {
    chapterFrame = 0;
    if (window.scrollY === selectedAtScrollY) return;
    selectedAtScrollY = undefined;

    const atBottom = window.scrollY > 0 &&
      Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
    if (atBottom) {
      setActiveChapter(chapters.at(-1).link);
      return;
    }

    const activationLine = header.getBoundingClientRect().bottom + 24;
    let nextLink = chapters[0].link;
    for (const { link, section } of chapters) {
      if (section.getBoundingClientRect().top > activationLine) break;
      nextLink = link;
    }
    setActiveChapter(nextLink);
  }

  function queueChapterUpdate() {
    if (!chapterFrame) chapterFrame = requestAnimationFrame(updateActiveChapter);
  }

  function syncChapterFragment() {
    const chapter = chapters.find(({ link }) => link.hash === window.location.hash);
    if (!chapter) {
      selectedAtScrollY = undefined;
      queueChapterUpdate();
      return;
    }
    // Short sections can share a scroll position near the bottom of the page.
    selectedAtScrollY = window.scrollY;
    setActiveChapter(chapter.link);
  }

  docSidebar.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.altKey) return;
    const chapter = chapters.find(({ link }) => link === event.target.closest('a'));
    if (!chapter) return;
    setActiveChapter(chapter.link);
    requestAnimationFrame(syncChapterFragment);
  });

  window.addEventListener('scroll', queueChapterUpdate, { passive: true });
  window.addEventListener('resize', queueChapterUpdate);
  window.addEventListener('hashchange', syncChapterFragment);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) queueChapterUpdate();
    else syncChapterFragment();
  });
  syncChapterFragment();
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const homeHeader = document.querySelector('.home-header');

if (homeHeader) {
  const destinations = [...homeHeader.querySelectorAll('.nav-links > a[href^="#"]')].map((link) => ({
    link,
    section: document.getElementById(link.hash.slice(1)),
  }));
  let currentLink = destinations[0].link;
  let headerFrame = 0;

  function updateHomeHeader() {
    headerFrame = 0;
    const compact = window.scrollY > 64;
    homeHeader.classList.toggle('is-compact', compact);
    const activationLine = Math.max(homeHeader.getBoundingClientRect().bottom + 32, window.innerHeight * .4);
    let nextLink = destinations[0].link;
    for (const { link, section } of destinations) {
      if (section.getBoundingClientRect().top <= activationLine) nextLink = link;
    }
    if (nextLink === currentLink) return;
    currentLink.removeAttribute('aria-current');
    nextLink.setAttribute('aria-current', 'location');
    currentLink = nextLink;
  }

  function queueHeaderUpdate() {
    if (!headerFrame) headerFrame = requestAnimationFrame(updateHomeHeader);
  }

  window.addEventListener('scroll', queueHeaderUpdate, { passive: true });
  window.addEventListener('resize', queueHeaderUpdate);
  window.addEventListener('pageshow', queueHeaderUpdate);
  window.addEventListener('hashchange', queueHeaderUpdate);
  updateHomeHeader();
}

const preview = document.querySelector('[data-preview]');

if (preview) {
  const slideButtons = [...preview.querySelectorAll('[data-slide]')];
  const panels = [...preview.querySelectorAll('[data-panel]')];
  const pauseToggle = preview.querySelector('[data-preview-pause]');
  const hasObserver = 'IntersectionObserver' in window;
  const rotationInterval = 3000;
  let activeIndex = 0;
  let paused = false;
  let keyboardInside = false;
  let inView = !hasObserver;
  let timer;
  let panelAnimation;

  function selectSlide(index) {
    activeIndex = index;
    slideButtons.forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === activeIndex));
    });
    panels.forEach((panel, index) => {
      panel.inert = index !== activeIndex;
    });

    panelAnimation?.cancel();
    if (!reducedMotion.matches) {
      panelAnimation = panels[activeIndex].animate(
        [{ opacity: .45, transform: 'translateY(7px)' }, { opacity: 1, transform: 'translateY(0)' }],
        { duration: 300, easing: 'ease-out' },
      );
    }
  }

  function updateRotation() {
    clearTimeout(timer);
    if (paused || keyboardInside || !inView || document.hidden || reducedMotion.matches) return;
    timer = setTimeout(() => {
      selectSlide((activeIndex + 1) % panels.length);
      updateRotation();
    }, rotationInterval);
  }

  function setPaused(value) {
    paused = value;
    pauseToggle.textContent = paused ? messages.resumePreview : messages.pausePreview;
    updateRotation();
  }

  slideButtons.forEach((button, index) => {
    button.addEventListener('click', () => {
      if (index !== activeIndex) selectSlide(index);
      setPaused(true);
    });
  });
  pauseToggle.addEventListener('click', () => setPaused(!paused));
  preview.addEventListener('focusin', (event) => {
    keyboardInside = event.target !== pauseToggle && event.target.matches(':focus-visible');
    updateRotation();
  });
  preview.addEventListener('focusout', (event) => {
    if (preview.contains(event.relatedTarget)) return;
    keyboardInside = false;
    updateRotation();
  });
  if (hasObserver) {
    const trackPreview = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      updateRotation();
    });
    trackPreview.observe(preview);
  }

  function syncMotionPreference() {
    pauseToggle.hidden = reducedMotion.matches;
    if (reducedMotion.matches) panelAnimation?.cancel();
    updateRotation();
  }

  reducedMotion.addEventListener('change', syncMotionPreference);
  document.addEventListener('visibilitychange', updateRotation);
  preview.querySelector('[data-preview-controls]').hidden = false;
  syncMotionPreference();
}

const revealTargets = document.querySelectorAll('.home [data-reveal]');
if (revealTargets.length && 'IntersectionObserver' in window) {
  function finishReveal(event) {
    const target = event.currentTarget;
    if (event.target !== target || event.animationName !== 'scroll-reveal') return;
    target.classList.remove('is-entering');
    target.removeEventListener('animationend', finishReveal);
    target.removeEventListener('animationcancel', finishReveal);
  }

  const reveal = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      reveal.unobserve(target);
      if (reducedMotion.matches || target.matches(':focus-within')) continue;
      target.addEventListener('animationend', finishReveal);
      target.addEventListener('animationcancel', finishReveal);
      target.classList.add('is-entering');
    }
  });
  revealTargets.forEach((element) => reveal.observe(element));
}

const scenarios = document.querySelector('#scenarios');

if (scenarios) {
  for (const item of scenarios.querySelectorAll('.scenario-item')) {
    const status = item.querySelector('.scenario-copy-status');
    item.addEventListener('toggle', () => {
      if (item.open) status.textContent = '';
    });
  }

  scenarios.addEventListener('click', async (event) => {
    const copy = event.target.closest('[data-copy-prompt]');
    if (!copy) return;
    const query = copy.closest('.scenario-query');
    const prompt = query.querySelector('textarea');
    const status = query.querySelector('.scenario-copy-status');
    try {
      await navigator.clipboard.writeText(prompt.value);
      status.textContent = messages.copied;
    } catch {
      prompt.select();
      prompt.focus();
      status.textContent = messages.selectedPrompt;
    }
  });
}

if (navigator.clipboard?.writeText) {
  for (const block of document.querySelectorAll('.code-block')) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-button';
    button.textContent = messages.copy;
    button.setAttribute('aria-live', 'polite');
    block.querySelector('.code-head').append(button);
    let reset;
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(block.querySelector('code').textContent.trim());
        button.textContent = messages.copied;
      } catch {
        button.textContent = messages.copyManually;
      }
      clearTimeout(reset);
      reset = setTimeout(() => { button.textContent = messages.copy; }, 1800);
    });
  }
}

const footerWechat = document.querySelector('.footer-wechat');

if (footerWechat) {
  let pinned = false;

  function closeWechatCode() {
    pinned = false;
    footerWechat.open = false;
  }

  footerWechat.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'mouse') footerWechat.open = true;
  });
  footerWechat.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse' && !pinned) closeWechatCode();
  });
  footerWechat.querySelector('summary').addEventListener('click', (event) => {
    event.preventDefault();
    pinned = !pinned;
    footerWechat.open = pinned;
  });
  document.addEventListener('pointerdown', (event) => {
    if (footerWechat.open && !footerWechat.contains(event.target)) closeWechatCode();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && footerWechat.open) closeWechatCode();
  });
}

const copyrightYear = document.querySelector('[data-copyright-year]');

if (copyrightYear) {
  function updateCopyrightYear() {
    copyrightYear.textContent = String(new Date().getFullYear());
  }

  updateCopyrightYear();
  window.addEventListener('pageshow', updateCopyrightYear);
}

const backToTop = document.querySelector('[data-back-to-top]');

if (backToTop) {
  const pageTop = document.getElementById('page-top');
  function updateBackToTop() {
    backToTop.hidden = window.scrollY < window.innerHeight * .85;
  }

  window.addEventListener('scroll', updateBackToTop, { passive: true });
  window.addEventListener('resize', updateBackToTop);
  window.addEventListener('pageshow', updateBackToTop);
  backToTop.addEventListener('click', (event) => {
    event.preventDefault();
    pageTop.focus({ preventScroll: true });
    window.scrollTo({
      top: 0,
      behavior: reducedMotion.matches ? 'instant' : 'smooth',
    });
  });
  updateBackToTop();
}
