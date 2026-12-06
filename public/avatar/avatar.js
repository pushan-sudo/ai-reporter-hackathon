/* 记者形象：window.avatar.setState(name) / intro() / whenIntroEnds()。
   不读取采访文字、不发送请求、不修改业务状态。状态由 app.js 决定；只监听界面交互以提供视觉反馈。 */
(function () {
  'use strict';
  const el = document.getElementById('avatar');
  const states = {
    idle: ['等你开口', '慢慢说，从你熟悉的经历开始。', '…'],
    listening: ['正在听你说', '不用组织成文章，想到什么就说什么。', '♡'],
    thinking: ['正在认真整理', '我在整理信息，准备下一步。', '…'],
    asking: ['想再问问你', '每一个小细节，都可能是故事的亮点。', '?'],
    done: ['初稿整理完成', '请看看文字是否准确表达了你的经历。', '✓'],
    error: ['遇到一点问题', '请查看页面提示，再决定如何继续。', '!']
  };
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current;
  let wakePet = () => {};
  let refreshPet = () => {};
  let showBubble = () => {};
  let reactToState = () => {};
  if (el) {
    // 日常只展示原有矢量小记者，不使用采访室图片。
    el.innerHTML = `
      <div class="av-shell">
        <div class="av-companion">
          <div class="av-stage" role="button" tabindex="0" aria-label="拖动小记者，方向键移动，Esc 在非采访页收起，P 暂停或继续动作" aria-describedby="av-drag-help">
            <svg class="av-portrait" viewBox="0 0 240 230" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
              <defs>
                <linearGradient id="av-skin" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff7ef"/><stop offset="1" stop-color="#ead5d6"/></linearGradient>
                <linearGradient id="av-hat" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#55709c"/><stop offset="1" stop-color="#26334f"/></linearGradient>
                <linearGradient id="av-coat" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f3dbb5"/><stop offset="1" stop-color="#bc9268"/></linearGradient>
              </defs>
              <ellipse cx="120" cy="214" rx="77" ry="8" fill="#263957" opacity=".11"/>
              <g class="av-actor">
              <g class="av-body">
                <path d="M77 143 Q50 155 48 195 Q48 210 66 211 H172 Q190 209 189 193 Q185 158 160 143Z" fill="url(#av-coat)" stroke="#a58361" stroke-width="2"/>
                <path d="M96 145 L120 157 144 145 132 199 108 199Z" fill="#fff9ed"/>
                <path d="M114 158 L126 158 130 166 124 172 130 199 120 207 110 199 116 172 110 166Z" fill="#9d3748"/>
                <path d="M94 146 L78 160 93 169 85 178 110 204 M146 146 L162 160 147 169 155 178 130 204" fill="none" stroke="#a58361" stroke-width="2.5" stroke-linejoin="round"/>
                <path d="M63 188 H87 M153 188 H175" stroke="#a58361" stroke-width="3" stroke-linecap="round"/>
                <circle cx="139" cy="190" r="3.2" fill="#775b44"/><circle cx="139" cy="203" r="3.2" fill="#775b44"/>
                <g class="av-notebook-arm">
                <g class="av-notebook" transform="rotate(12 174 180)">
                  <rect x="154" y="153" width="43" height="52" rx="5" fill="#875c45"/>
                  <rect x="151" y="150" width="43" height="51" rx="4" fill="#fff0d9" stroke="#b79472" stroke-width="1.5"/>
                  <path d="M158 150v-5 m9 5v-5 m9 5v-5 m9 5v-5" stroke="#54423b" stroke-width="3" stroke-linecap="round"/>
                  <path d="M159 163h26 m-26 8h26 m-26 8h19" stroke="#c9ad8d" stroke-width="2" stroke-linecap="round"/>
                  <path class="av-pen" d="M188 147l-14 38" stroke="#aa773d" stroke-width="4" stroke-linecap="round"/>
                </g>
                <ellipse cx="190" cy="193" rx="14" ry="13" fill="url(#av-skin)" stroke="#d8bdb6" stroke-width="1.5"/>
                </g>
              </g>
              <g class="av-head">
                <rect x="35" y="86" width="25" height="49" rx="12" fill="#334965" stroke="#7490b2" stroke-width="3"/>
                <rect x="180" y="86" width="25" height="49" rx="12" fill="#334965" stroke="#7490b2" stroke-width="3"/>
                <rect x="49" y="57" width="142" height="100" rx="45" fill="url(#av-skin)" stroke="#d6bfc2" stroke-width="2"/>
                <ellipse cx="75" cy="124" rx="11" ry="5" fill="#eda5ad" opacity=".65"/><ellipse cx="166" cy="124" rx="11" ry="5" fill="#eda5ad" opacity=".65"/>
                <g class="av-eyes">
                  <g class="av-eyes-normal"><ellipse cx="90" cy="105" rx="12" ry="15" fill="#263044"/><circle cx="94" cy="100" r="4" fill="white"/><ellipse cx="151" cy="105" rx="12" ry="15" fill="#263044"/><circle cx="155" cy="100" r="4" fill="white"/></g>
                  <path class="av-sleep-closed" d="M78 103 Q90 113 102 103 M139 103 Q151 113 163 103" stroke="#293143" stroke-width="4.5" stroke-linecap="round" fill="none"/>
                  <g class="av-eyes-wink" fill="none" stroke="#293143" stroke-width="5" stroke-linecap="round"><path d="M79 107q11-15 23 0 M140 107q11-15 23 0"/></g>
                  <g class="av-eyes-worried" fill="none" stroke="#293143" stroke-width="4" stroke-linecap="round"><path d="M82 102l13-5 M145 97l13 5 M85 111h10 M146 111h10"/></g>
                </g>
                <g class="av-mouth-smile"><path d="M110 124q10 7 20 0 Q130 139 120 139 Q110 139 110 124" fill="#7f3542"/><path d="M114 135q6-6 12 0" fill="#e87a85"/></g>
                <path class="av-mouth-think" d="M114 130q6-2 12 0" fill="none" stroke="#744a52" stroke-width="3.5" stroke-linecap="round"/>
                <path class="av-mouth-error" d="M113 134q7-8 14 0" fill="none" stroke="#744a52" stroke-width="3" stroke-linecap="round"/>
                <g class="av-sleep-cap">
                <path d="M47 77Q43 41 78 24Q111 7 144 22Q178 29 188 64L196 78Q167 65 148 66Q91 56 47 77Z" fill="url(#av-hat)" stroke="#283952" stroke-width="2"/>
                <path d="M48 70Q110 46 184 65L190 79Q120 62 49 86Z" fill="#33496f" stroke="#263750" stroke-width="2"/>
                <path d="M59 68l4 10m7-14l4 11m8-14l3 11m9-13l3 10m10-11l2 10m11-10l1 10m11-10l1 10m11-9l-1 10m11-8l-1 10m11-7l-2 10" stroke="#6880a5" stroke-width="1.8" opacity=".65"/>
                <circle class="av-cap-pom" cx="188" cy="73" r="12" fill="#f5dfc1" stroke="#d6bd9d" stroke-width="1.5"/>
                <g transform="rotate(-17 68 67)"><rect x="45" y="57" width="43" height="18" rx="2" fill="#f1cf9b"/><text x="66.5" y="70" text-anchor="middle" font-size="10" font-weight="bold" font-family="sans-serif" fill="#263044">PRESS</text></g>
                </g>
              </g>
              <g class="av-glass">
                <!-- 保留原道具组的几何边界，让原有动画的旋转中心不变。 -->
                <rect x="44" y="79" width="75" height="115" fill="none" stroke="none" pointer-events="none"/>
                <g transform="translate(60 178) rotate(19)">
                  <rect x="-7" y="-40" width="14" height="45" rx="5" fill="#344762" stroke="#223249" stroke-width="2"/>
                  <path d="M-3 -29V-5" stroke="#738baa" stroke-width="2" stroke-linecap="round"/>
                  <rect x="-13" y="-64" width="26" height="29" rx="13" fill="#344054" stroke="#212b3c" stroke-width="2"/>
                  <path d="M-8 -58h16 M-11 -53h22 M-11 -48h22 M-10 -43h20 M-6 -60v21 M0 -62v24 M6 -60v21" fill="none" stroke="#8393a6" stroke-width="1" opacity=".8"/>
                  <rect x="-11" y="-38" width="22" height="5" rx="2" fill="#d7b17a" stroke="#99754c" stroke-width="1"/>
                </g>
                <ellipse cx="60" cy="178" rx="16" ry="16" fill="url(#av-skin)" stroke="#d8bdb6" stroke-width="1.5"/>
              </g>
              </g>
            </svg>
            <div class="av-signal" aria-hidden="true"><span class="av-symbol"></span></div>
          </div>
          <div class="av-copy">
            <div class="av-label" role="status" aria-live="polite" aria-atomic="true"></div>
            <p class="av-description av-sr-only"></p>
          </div>
        </div>
      </div>
      <button type="button" class="av-edge-hat" aria-label="小记者睡着了，点击唤醒" title="小记者睡着了，点击唤醒"><span class="av-sleep-bubble" aria-hidden="true">ZZZ</span></button>
      <p class="av-sr-only" id="av-drag-help">可拖动小记者到任意位置；方向键移动，Esc 在非采访页收起，P 暂停或继续动作。闲置后自动睡着，鼠标移到睡着的小记者或轻触即可叫出；采访页始终显示。</p>`;
  }
  // 开场独立于六种业务状态。只复用已有 SVG 角色和麦克风，绝不重画角色。
  const INTRO_MS = 4100;
  const INTRO_GREETING = '你好，我是Max，你想对我说什么？';
  const INTRO_GREETING_MS = 3600;
  const INTRO_TOTAL_MS = INTRO_MS + INTRO_GREETING_MS;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let dialog = null;
  let introTimer = null;
  let greetingTimer = null;
  function buildIntro() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.className = 'av-intro-dialog';
    dialog.setAttribute('aria-label', '小记者的采访间开场');
    dialog.innerHTML = `
      <div class="av-intro-frame">
        <svg class="av-intro-scene" viewBox="0 0 640 400" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="av-room-wall" x2="0" y2="1"><stop stop-color="#253853"/><stop offset="1" stop-color="#4a5d75"/></linearGradient>
            <linearGradient id="av-room-floor" x2="0" y2="1"><stop stop-color="#b58b68"/><stop offset="1" stop-color="#73543e"/></linearGradient>
            <radialGradient id="av-room-light"><stop stop-color="#ffd89c" stop-opacity=".72"/><stop offset="1" stop-color="#ffd89c" stop-opacity="0"/></radialGradient>
          </defs>
          <!-- 第一幕：空采访室。没有人物、麦克风，也没有原始图片。 -->
          <rect width="640" height="400" fill="url(#av-room-wall)"/>
          <path d="M0 272H640V400H0Z" fill="url(#av-room-floor)"/>
          <path d="M0 270H640M0 315H640M0 363H640M140 272L70 400M240 272L210 400M400 272L430 400M500 272L570 400" stroke="#d3ab82" stroke-opacity=".26" stroke-width="2"/>
          <rect x="30" y="35" width="146" height="158" rx="6" fill="#17263e" stroke="#70839e" stroke-width="5"/>
          <rect x="40" y="45" width="126" height="138" rx="2" fill="#324c71"/>
          <circle cx="139" cy="74" r="18" fill="#f4debb"/>
          <path d="M40 151L66 129 83 145 113 116 166 154V183H40Z" fill="#243954"/>
          <path d="M103 45V183M40 112H166" stroke="#70839e" stroke-width="4"/>
          <rect x="462" y="36" width="148" height="178" rx="8" fill="#805d45" stroke="#ad8561" stroke-width="3"/>
          <rect x="472" y="46" width="128" height="157" fill="#3c3440"/>
          <path d="M472 99H600M472 151H600" stroke="#ab815c" stroke-width="6"/>
          <g stroke="#354159" stroke-width="1.5"><rect x="482" y="57" width="15" height="38" rx="2" fill="#8da0bb"/><rect x="499" y="64" width="14" height="31" rx="2" fill="#c6986f"/><rect x="515" y="53" width="16" height="42" rx="2" fill="#60758e"/><rect x="483" y="110" width="17" height="37" rx="2" fill="#c8b198"/><rect x="503" y="116" width="15" height="31" rx="2" fill="#a66559"/><rect x="521" y="104" width="17" height="43" rx="2" fill="#8491aa"/></g>
          <path d="M568 90q-12-24-7-34 15 8 16 31 7-23 20-23-2 22-20 26" fill="#8ba593"/>
          <path d="M563 86H588L584 96H568Z" fill="#b68d72"/>
          <rect x="196" y="42" width="140" height="57" rx="7" fill="#253249" stroke="#9a876f" stroke-width="2"/>
          <text x="266" y="64" fill="#f2d8b4" font-size="11" letter-spacing="2" text-anchor="middle" font-family="sans-serif">INTERVIEW ROOM</text>
          <text x="266" y="85" fill="#f8f0e3" font-size="15" letter-spacing="3" text-anchor="middle" font-family="sans-serif">采访间</text>
          <!-- 空椅、木桌、暖灯：桌子位于角色之后，避免遮住角色原来的手和笔记本。 -->
          <ellipse cx="126" cy="209" rx="113" ry="123" fill="url(#av-room-light)"/>
          <rect x="77" y="175" width="118" height="99" rx="23" fill="#31445e" stroke="#697c96" stroke-width="3"/>
          <path d="M90 253H182L193 280H79Z" fill="#283c56"/>
          <rect x="30" y="238" width="222" height="18" rx="5" fill="#ccaa84" stroke="#8a654b" stroke-width="2"/>
          <path d="M45 256H62V334H45ZM219 256H236V334H219Z" fill="#88654e"/>
          <path d="M56 231H105M81 231L92 164 121 142" stroke="#c49a62" stroke-width="6" stroke-linecap="round" fill="none"/>
          <path d="M100 150Q108 122 131 131Q149 142 144 162Z" fill="#f1c17e" stroke="#a68152" stroke-width="2"/>
          <path d="M103 152L142 163" stroke="#fff1c9" stroke-width="4" stroke-linecap="round"/>
          <rect x="161" y="225" width="58" height="7" rx="2" fill="#64778e"/><rect x="165" y="217" width="50" height="7" rx="2" fill="#d3b89b"/>
          <ellipse cx="466" cy="357" rx="125" ry="20" fill="#684b3c" opacity=".35"/>
          <rect x="542" y="261" width="60" height="57" rx="12" fill="#2c415b" stroke="#778ba4" stroke-width="3"/>
          <path d="M548 317L541 347M596 317L603 347" stroke="#574638" stroke-width="7" stroke-linecap="round"/>
          <g class="av-intro-mic-track"></g>
          <g class="av-intro-reporter-track"></g>
        </svg>
        <div class="av-intro-greeting" role="status" aria-live="polite" aria-atomic="true">
          <span class="av-intro-greeting-kicker">MAX · AI 小记者</span>
          <span class="av-intro-greeting-text">你好，我是Max，你想对我说什么？</span>
        </div>
        <div class="av-intro-footer">
          <span class="av-intro-title">欢迎来到采访间</span>
          <button type="button" class="av-intro-skip">跳过开场</button>
        </div>
      </div>`;
    // 复制现有矢量图，不改变帽子、五官、身体、笔记本或麦克风路径。
    const portrait = el.querySelector('.av-portrait').cloneNode(true);
    portrait.setAttribute('class', 'av-intro-portrait');
    // 保留日常 SVG 的原 ID，并给复制品独立的渐变 ID，避免冲突。
    const idMap = new Map();
    portrait.querySelectorAll('[id]').forEach(node => {
      const previous = node.id;
      node.id = 'av-intro-' + previous;
      idMap.set(previous, node.id);
    });
    portrait.querySelectorAll('*').forEach(node => {
      for (const attribute of Array.from(node.attributes)) {
        const value = attribute.value.replace(/url\(#([^)]+)\)/g,
          (match, id) => idMap.has(id) ? `url(#${idMap.get(id)})` : match);
        if (value !== attribute.value) node.setAttribute(attribute.name, value);
      }
    });
    const place = svg => {
      svg.setAttribute('x', '307'); svg.setAttribute('y', '139');
      svg.setAttribute('width', '232'); svg.setAttribute('height', String(232 * 230 / 240));
    };
    place(portrait);
    // 飞入的道具就是角色手里的同一支话筒；停在原握持位置，入场后无缝交接。
    const held = portrait.querySelector('.av-glass > g');
    const flying = document.createElementNS(SVG_NS, 'svg');
    flying.setAttribute('viewBox', '0 0 240 230');
    place(flying);
    flying.appendChild(held.cloneNode(true));
    held.classList.add('av-intro-held-mic');
    dialog.querySelector('.av-intro-mic-track').appendChild(flying);
    dialog.querySelector('.av-intro-reporter-track').appendChild(portrait);
    dialog.querySelector('.av-intro-skip').addEventListener('click', stopIntro);
    dialog.addEventListener('cancel', event => { event.preventDefault(); stopIntro(); });
    dialog.addEventListener('close', () => {
      if (!dialog.open) { clearTimeout(introTimer); introTimer = null; dialog.classList.remove('av-playing'); el.classList.remove('av-opening'); }
    });
    document.body.appendChild(dialog);
    return dialog;
  }
  function stopIntro() {
    clearTimeout(introTimer);
    clearTimeout(greetingTimer);
    introTimer = null;
    greetingTimer = null;
    if (dialog) {
      const wasOpen = dialog.open;
      dialog.classList.remove('av-playing', 'av-greeting-visible');
      if (dialog.open) dialog.close();
      el.classList.remove('av-opening');
      if (wasOpen) wakePet();
    }
  }
  function whenIntroEnds() {
    if (!dialog?.open) return Promise.resolve();
    return new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
  }
  const label = el && el.querySelector('.av-label');
  const description = el && el.querySelector('.av-description');
  const symbol = el && el.querySelector('.av-symbol');
  function clearGreeting() {
    clearTimeout(greetingTimer);
    greetingTimer = null;
    if (!el) return;
    el.classList.remove('av-greeting', 'av-speaking');
    if (label && description && current && states[current]) {
      label.textContent = states[current][0];
      description.textContent = states[current][1];
    }
  }
  function showGreeting() {
    if (!el || !label || !description || current !== 'idle') return;
    clearTimeout(greetingTimer);
    label.textContent = INTRO_GREETING;
    description.textContent = INTRO_GREETING;
    el.classList.add('av-greeting');
    if (!motion.matches) el.classList.add('av-speaking');
    showBubble(INTRO_GREETING_MS);
    greetingTimer = window.setTimeout(() => {
      el.classList.remove('av-greeting', 'av-speaking');
      if (current && states[current]) {
        label.textContent = states[current][0];
        description.textContent = states[current][1];
      }
      greetingTimer = null;
    }, INTRO_GREETING_MS);
  }
  function setState(name) {
    if (!el || !Object.prototype.hasOwnProperty.call(states, name)) return;
    // 如果业务开始处理请求，立即让出画面，不阻塞采访流程。
    if (name !== 'idle') { clearGreeting(); stopIntro(); }
    if (name === current) { if (name === 'listening' || name === 'thinking') wakePet(); return; }
    if (current) el.classList.remove('av-' + current);
    current = name;
    el.classList.add('av-' + name);
    const [title, detail, mark] = states[name];
    label.textContent = title;
    description.textContent = detail;
    symbol.textContent = mark;
    wakePet();
    showBubble();
    reactToState(name);
  }
  function intro() {
    if (!el) return;
    // 避免 app.js 与页面加载兜底同时触发时重复重播。
    if (dialog && dialog.open && dialog.classList.contains('av-playing')) return;
    clearGreeting();
    stopIntro();
    // 减少动态效果时跳过场景动画，但保留静态开场白。
    if (motion.matches) { wakePet(); showGreeting(); return; }
    const opening = buildIntro();
    if (typeof opening.showModal !== 'function') return;
    try { opening.showModal(); } catch (_) { return; }
    void opening.offsetWidth;
    el.classList.add('av-opening');
    refreshPet();
    opening.classList.add('av-playing');
    // Max 先完成话筒交接，再在同一个采访室画面里说开场白。
    greetingTimer = window.setTimeout(() => {
      if (opening.open) opening.classList.add('av-greeting-visible');
      greetingTimer = null;
    }, INTRO_MS);
    introTimer = window.setTimeout(stopIntro, INTRO_TOTAL_MS);
  }
  // 系统偏好在播放中改变时也立即关闭开场。
  function onMotionChange(event) {
    if (event.matches) stopIntro();
    refreshPet();
  }

  // 悬浮与侧边隐藏是纯视觉行为，不增加业务状态或对外接口。
  if (el) {
    const shell = el.querySelector('.av-shell');
    const stage = el.querySelector('.av-stage');
    const hat = el.querySelector('.av-edge-hat');
    // 同一个完整 SVG 旋转并滑到屏幕外，不使用另一个头像替身。
    // 透明按钮仅提供睡眠区的鼠标、触屏和键盘命中范围。
    hat.setAttribute('aria-label','小记者睡着了，唤醒小记者');
    hat.title = '唤醒小记者';
    const IDLE_MS = 4400; // 加上 480ms 退场，不超过 5 秒
    const POS_KEY = 'air.avatarPos.v2'; // 12/6：默认改停左边，换 key 让旧的「右边」记录失效
    const MARGIN = 12;
    const DEFAULT_EDGE = 'left'; // 12/6：采访时小记者默认停在左边，离对话框近
    const defaultY = (b, r) => b.top + Math.round(Math.max(0, b.height - r.height) * 0.68);
    let position = null;
    let edge = DEFAULT_EDGE;
    let edgeY = 0;
    let sheltered = false;
    let drag = null;
    let hovering = false;
    let hideTimer = null;
    let resizeFrame = 0;
    let paused = false;
    let waking = false, wakeTimer = null, bubbleTimer = null, tapTimer = null;
    let scrollFrame = 0, ignoreHatUntil = 0, suppressClickUntil = 0;
    let travelTimer = null, feedbackTimer = null, lastFeedback = -Infinity;
    const BUBBLE_RESERVE = 72;
    showBubble = (ms = 3000) => {
      clearTimeout(bubbleTimer);
      el.classList.add('av-bubble-visible');
      bubbleTimer = setTimeout(() => el.classList.remove('av-bubble-visible'), ms);
    };
    const clamp = (n, min, max) => Math.min(Math.max(n, min), Math.max(min, max));
    function isInterviewing() {
      const screen = document.getElementById('screen-interview');
      return !!screen && !screen.hidden;
    }
    function bounds() {
      const v = window.visualViewport;
      return { left: v ? v.offsetLeft : 0, top: v ? v.offsetTop : 0,
        width: v ? v.width : document.documentElement.clientWidth,
        height: v ? v.height : document.documentElement.clientHeight };
    }
    function size() { return { width: shell.offsetWidth, height: shell.offsetHeight }; }
    function place(x, y) {
      shell.style.setProperty('--av-left', `${x}px`);
      shell.style.setProperty('--av-top', `${y}px`);
    }
    function move(x, y) {
      const b = bounds(), r = size();
      position = { x: clamp(x, b.left + MARGIN, b.left + b.width - r.width - MARGIN),
        y: clamp(y, b.top + MARGIN, b.top + b.height - r.height - MARGIN) };
      place(position.x, position.y);
      el.classList.toggle('av-over-control', !drag && overlapsControls(position.x, position.y, r.width, r.height));
    }
    function protectedRects() {
      return Array.from(document.querySelectorAll('button,input,textarea,select,a[href],[contenteditable="true"]'))
        .filter(n => !el.contains(n) && !n.closest('.av-intro-dialog') && n.getClientRects().length)
        .map(n => n.getBoundingClientRect()).filter(r => r.width && r.height);
    }
    function overlapsControls(x, y, w, h) {
      const top = y - BUBBLE_RESERVE;
      return protectedRects().some(r =>
        r.left < x + w + 4 && r.right > x - 4 &&
        r.top < y + h + 4 && r.bottom > top - 4
      );
    }
    function bestSafeY(x, y, w, h) {
      const b = bounds();
      const lo = b.top + MARGIN + BUBBLE_RESERVE;
      const hi = Math.max(lo, b.top + b.height - h - MARGIN);
      const target = clamp(y, lo, hi);
      const rects = protectedRects().filter(r => r.left < x + w + 4 && r.right > x - 4);
      const raw = [target, lo, hi, ...rects.flatMap(r => [r.top - h - 5, r.bottom + BUBBLE_RESERVE + 5])];
      const candidates = [...new Set(raw.map(n => clamp(n, lo, hi)))];
      const score = yy => {
        const top = yy - BUBBLE_RESERVE - 4;
        const bottom = yy + h + 4;
        let count = 0, area = 0;
        for (const r of rects) {
          const iw = Math.max(0, Math.min(x + w + 4, r.right) - Math.max(x - 4, r.left));
          const ih = Math.max(0, Math.min(bottom, r.bottom) - Math.max(top, r.top));
          if (iw > 0 && ih > 0) { count += 1; area += iw * ih; }
        }
        return { y: yy, count, area, distance: Math.abs(yy - target) };
      };
      return candidates.map(score).sort((a, b) =>
        a.count - b.count || a.area - b.area || a.distance - b.distance
      )[0];
    }
    function safeY(x, y, w, h) { return bestSafeY(x, y, w, h).y; }
    function edgeX(b, r, side = edge) {
      return side === 'left' ? b.left + MARGIN : b.left + b.width - r.width - MARGIN;
    }
    function bestDock(preferred, y) {
      const b = bounds(), r = size();
      const first = { edge: preferred, x: edgeX(b, r, preferred), ...bestSafeY(edgeX(b, r, preferred), y, r.width, r.height) };
      const otherSide = preferred === 'left' ? 'right' : 'left';
      const secondX = edgeX(b, r, otherSide);
      const second = { edge: otherSide, x: secondX, ...bestSafeY(secondX, y, r.width, r.height) };
      return (second.count < first.count || (second.count === first.count && second.area < first.area)) ? second : first;
    }
    function savePosition() {
      const b = bounds(), r = size();
      try { localStorage.setItem(POS_KEY,JSON.stringify({edge, y:clamp((position.y-b.top)/Math.max(1,b.height-r.height),0,1)})); } catch(_) {}
    }
    function dock(save = false) {
      const b = bounds(), r = size();
      const preferred = position.x + r.width / 2 < b.left + b.width / 2 ? 'left' : 'right';
      const chosen = bestDock(preferred, position.y);
      edge = chosen.edge;
      move(chosen.x, chosen.y);
      el.classList.toggle('av-edge-left', edge === 'left');
      if (save) savePosition();
    }
    function placeHat() {
      const b = bounds(), r = size(), style = getComputedStyle(el);
      const angle = (Number(style.getPropertyValue('--av-peek-angle')) || 18) * Math.PI / 180;
      const depth = (Number(style.getPropertyValue('--av-peek-depth')) || 60) / 100;
      // 还原倾斜探身睡觉的几何位置：露得少时给倾斜后靠近边缘的道具留一点空间。
      const centerInset = r.width * (depth - .5) + r.height * Math.sin(angle) * (1 - depth) ** 2 * 2.4;
      const left = edge === 'left';
      const edgeLine = left ? b.left : b.left + b.width;
      const hitW = Math.max(44, (r.width * Math.cos(angle) + r.height * Math.sin(angle)) / 2 + centerInset);
      const hitH = r.width * Math.sin(angle) + r.height * Math.cos(angle);
      const x = left ? edgeLine : edgeLine - hitW;
      edgeY = safeY(x, edgeY, hitW, hitH);
      hat.style.setProperty('--av-hat-y', `${edgeY}px`);
      hat.style.setProperty('--av-hat-x', `${x}px`);
      hat.style.setProperty('--av-hit-w', `${hitW}px`);
      hat.style.setProperty('--av-hit-h', `${hitH}px`);
      el.classList.toggle('av-edge-left', left);
      const centerX = edgeLine + (left ? centerInset : -centerInset);
      place(centerX - r.width / 2, edgeY + (hitH - r.height) / 2);
    }
    function endTravelLater() {
      clearTimeout(travelTimer);
      travelTimer = setTimeout(() => {
        el.classList.remove('av-travel','av-entering');
        refreshBounds();
        if (!sheltered && !hideTimer) scheduleHide();
      }, 600);
    }
    function clearHide() { clearTimeout(hideTimer); hideTimer = null; }
    function keyboardFocus() { return stage === document.activeElement && stage.matches(':focus-visible'); }
    function scheduleHide() {
      clearHide();
      if (motion.matches || isInterviewing() || sheltered || waking || drag || hovering ||
          keyboardFocus() || document.hidden || current === 'thinking' || el.classList.contains('av-opening')) return;
      hideTimer = setTimeout(shelter, IDLE_MS);
    }
    function shelter(force = false) {
      clearHide();
      if (motion.matches || isInterviewing() || sheltered || waking || drag || el.classList.contains('av-opening')) return;
      if (!force && (hovering || keyboardFocus() || current === 'thinking')) return;
      const b = bounds(), r = size();
      edge = position.x + r.width / 2 < b.left + b.width / 2 ? 'left' : 'right';
      edgeY = position.y + r.height * .18;
      el.classList.remove('av-bubble-visible');
      sheltered = true;
      hovering = false;
      el.classList.remove('av-entering');
      clearTimeout(travelTimer);
      el.classList.add('av-travel', 'av-sheltered');
      placeHat();
      endTravelLater();
      stage.tabIndex = -1;
      stage.setAttribute('aria-hidden', 'true');
      hat.tabIndex = 0;
      hat.removeAttribute('aria-hidden');
      if (force && document.activeElement === stage) hat.focus({preventScroll: true});
    }
    function reveal(focus = false, animate = false) {
      if (!sheltered) { scheduleHide(); return; }
      if (waking && animate) return;
      clearTimeout(wakeTimer);
      const finish = () => {
        waking = false;
        const b = bounds(), r = size();
        const restoreFocus = focus || document.activeElement === hat;
        sheltered = false;
        el.classList.remove('av-sheltered','av-waking');
        el.classList.add('av-travel','av-entering');
        endTravelLater();
        stage.tabIndex = 0; stage.removeAttribute('aria-hidden');
        hat.tabIndex = -1; hat.setAttribute('aria-hidden','true');
        const x=edgeX(b,r);
        move(x,safeY(x,edgeY-r.height*.18,r.width,r.height));
        if (restoreFocus) stage.focus({preventScroll:true});
        if (!motion.matches && !paused) feedback('nod');
        showBubble(); scheduleHide();
      };
      if(animate && !motion.matches && !paused) {
        waking = true; el.classList.add('av-waking');
        wakeTimer = setTimeout(finish,220);
      } else finish();
    }
    wakePet = () => reveal(false,true);
    function refreshBounds() {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        const b = bounds(), r = size();
        if (el.classList.contains('av-travel') && !motion.matches) return;
        if (isInterviewing() && sheltered) { reveal(false, false); return; }
        if (sheltered) { placeHat(); return; }
        if (!drag) {
          const preferred = edge || DEFAULT_EDGE;
          const startY = position ? position.y : defaultY(b, r);
          const chosen = bestDock(preferred, startY);
          edge = chosen.edge;
          move(chosen.x, chosen.y);
          el.classList.toggle('av-edge-left', edge === 'left');
        }
      });
    }
    refreshPet = () => {
      if (motion.matches) {
        clearHide();
        el.classList.remove('av-travel', 'av-entering', 'av-waking', 'av-tapped',
          'av-feedback-nod', 'av-feedback-note');
        if (waking) reveal(false, false);
      }
      if (isInterviewing() && sheltered) reveal(false, false);
      refreshBounds();
      scheduleHide();
    };
    function finishDrag(event) {
      if (!drag || (event && event.pointerId !== drag.id)) return;
      const {id, moved} = drag;
      drag = null;
      el.classList.remove('av-dragging');
      if (stage.hasPointerCapture(id)) stage.releasePointerCapture(id);
      // 触屏不存在持续悬停；鼠标释放后根据实际命中重新判断。
      hovering = !!(event && event.pointerType === 'mouse' && stage.matches(':hover'));
      if (moved) {
        suppressClickUntil = performance.now() + 500;
        el.classList.add('av-travel');
        dock(true);
        endTravelLater();
      }
      else if (event && event.type === 'pointerup') {
        if(event.pointerType === 'touch') { ignoreHatUntil=performance.now()+350; shelter(true); }
        else {
          showBubble(); clearTimeout(tapTimer); el.classList.remove('av-tapped');
          void stage.offsetWidth; el.classList.add('av-tapped');
          tapTimer=setTimeout(()=>el.classList.remove('av-tapped'),650);
        }
      }
      scheduleHide();
    }
    stage.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || drag || sheltered) return;
      clearHide();
      el.classList.remove('av-travel', 'av-entering');
      const rect = shell.getBoundingClientRect();
      position = {x: rect.left, y: rect.top};
      drag = {id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top, sx:event.clientX, sy:event.clientY, moved:false};
      stage.setPointerCapture(event.pointerId);
      el.classList.add('av-dragging');
      event.preventDefault();
    });
    stage.addEventListener('pointermove', event => {
      if (drag && drag.id === event.pointerId) {
        if (Math.hypot(event.clientX-drag.sx,event.clientY-drag.sy)>5) drag.moved=true;
        if(drag.moved) move(event.clientX - drag.dx, event.clientY - drag.dy);
      }
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(type, finishDrag);
    stage.addEventListener('click', event => {
      if (performance.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    });
    stage.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') { hovering = true; clearHide(); } });
    stage.addEventListener('pointerleave', () => { hovering = false; scheduleHide(); });
    stage.addEventListener('focus', scheduleHide);
    stage.addEventListener('blur', scheduleHide);
    stage.addEventListener('keydown', event => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault(); shelter(true); return;
      }
      if (event.key.toLowerCase() === 'p') {
        event.preventDefault(); paused = !paused;
        el.classList.toggle('av-paused', paused);
        stage.setAttribute('aria-label', paused ? '小记者动作已暂停，P 继续，方向键移动，Esc 隐藏' : '拖动小记者，方向键移动，Esc 在非采访页收起，P 暂停或继续动作');
        return;
      }
      const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (!Object.prototype.hasOwnProperty.call(directions, event.key)) return;
      event.preventDefault(); el.classList.remove('av-travel');
      const [dx, dy] = directions[event.key]; const step = event.shiftKey ? 48 : 16;
      move(position.x + dx * step, position.y + dy * step); edge=position.x+size().width/2<bounds().left+bounds().width/2?'left':'right'; savePosition(); scheduleHide();
    });
    hat.tabIndex = -1;
    hat.setAttribute('aria-hidden', 'true');
    hat.addEventListener('pointerdown', event => { if(event.pointerType === 'touch' && performance.now() >= ignoreHatUntil) reveal(false,true); });
    hat.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') reveal(false,true); });
    hat.addEventListener('click', event => { if(performance.now()<ignoreHatUntil) return; reveal(event.detail === 0 && event.pointerType !== 'touch',true); });
    // 采访反馈只读取事件发生与素材卡数量，不读取文字、不调用业务接口。
    function feedback(kind) {
      if (kind !== 'note' && performance.now()-lastFeedback < 900) return;
      lastFeedback=performance.now();
      clearTimeout(feedbackTimer);
      el.classList.remove('av-feedback-nod','av-feedback-note');
      void stage.offsetWidth;
      el.classList.add(kind==='note'?'av-feedback-note':'av-feedback-nod');
      feedbackTimer=setTimeout(()=>el.classList.remove('av-feedback-nod','av-feedback-note'),850);
    }
    reactToState = name => {
      if (name==='listening') feedback('nod');
      if (name==='asking') feedback('note');
    };
    document.addEventListener('input', event => {
      if (event.target.id !== 'answer-input' || !['idle','listening','asking'].includes(current)) return;
      wakePet();
      if (!sheltered && !waking) feedback('nod');
      scheduleHide();
    }, {passive:true});
    const board = document.getElementById('cards-board');
    if (board && window.MutationObserver) {
      let cardCount = board.querySelectorAll('.card').length;
      new MutationObserver(() => {
        const next = board.querySelectorAll('.card').length;
        if (next > cardCount && ['listening','thinking','asking'].includes(current)) {
          wakePet(); feedback('note');
        }
        cardCount = next;
      }).observe(board,{childList:true,subtree:true});
    }
    document.addEventListener('visibilitychange', () => {
      el.classList.toggle('av-tab-hidden', document.hidden);
      scheduleHide();
    });
    window.addEventListener('resize', refreshBounds);
    // 滚动时避让输入、发送及复制等操作区；不读取任何采访文字。
    window.addEventListener('scroll',()=>{ if(!scrollFrame) scrollFrame=requestAnimationFrame(()=>{scrollFrame=0; if(!drag)refreshBounds();}); },{passive:true});
    document.addEventListener('focusin',event=>{ if(!el.contains(event.target)) refreshBounds(); });
    if (window.MutationObserver && document.getElementById('app')) {
      new MutationObserver(records => {
        if (records.some(r => !el.contains(r.target))) {
          if (isInterviewing() && sheltered) reveal(false, false);
          refreshBounds();
          scheduleHide();
        }
      }).observe(document.getElementById('app'), {
        subtree: true, childList: true, attributes: true, attributeFilter: ['hidden']
      });
    }
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', refreshBounds);
      window.visualViewport.addEventListener('scroll', refreshBounds);
    }
    if (window.ResizeObserver) new ResizeObserver(refreshBounds).observe(shell);
    const b = bounds(), r = size();
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(POS_KEY)); } catch (_) {}
    if (stored && ['left', 'right'].includes(stored.edge) && Number.isFinite(stored.y)) edge = stored.edge;
    const y = stored && Number.isFinite(stored.y)
      ? b.top + clamp(stored.y, 0, 1) * (b.height - r.height)
      : defaultY(b, r);
    const chosen = bestDock(edge || DEFAULT_EDGE, y);
    edge = chosen.edge;
    move(chosen.x, chosen.y);
    el.classList.toggle('av-edge-left', edge === 'left');
    refreshBounds();
  }
  if (motion.addEventListener) motion.addEventListener('change', onMotionChange);
  else if (motion.addListener) motion.addListener(onMotionChange);
  window.avatar = Object.freeze({ setState, intro, whenIntroEnds });
  setState('idle');

  // 页面刷新后在首页自动播放；若恢复的是采访页或成稿页，则不打断用户当前流程。
  window.addEventListener('load', () => {
    const home = document.getElementById('screen-home');
    const interview = document.getElementById('screen-interview');
    const draft = document.getElementById('screen-draft');
    if (current === 'idle' && home && !home.hidden &&
        (!interview || interview.hidden) && (!draft || draft.hidden)) {
      intro();
    }
  }, { once: true });
})();
