/*!
 * DawnLoading —— 破晓工作室 · 通用加载动画
 * 零依赖 · 纯 Canvas 2D · 可 seek 的确定性时间轴
 * v1.0.0
 */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 基础工具
   * ------------------------------------------------------------------ */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return clamp(v, 0, 1); }
  function progress(t, start, end) { return clamp01((t - start) / (end - start)); }
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
  function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutBack(t) {
    var c1 = 0.9, c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  /* ------------------------------------------------------------------ *
   * 视觉常量（设计单位，球半径 R = 100）
   * ------------------------------------------------------------------ */
  var R = 100;
  var INK = '#000000';
  var TEXT_INK = '#0b0b0c';
  var PAPER = '#ffffff';

  // 球体轮廓线（细描边，黑球阶段即在）
  var BALL_LINE = 3;

  // 分半接点：轨道环与球体轮廓的两个下侧交点（位置沿用原接点，不移动）。
  // 分界线不是另画的独立曲线，而是轨道椭圆穿过球体的那一段（前沿），
  // 所以切线、曲率、倾角与轨道环完全一致，两端无缝相接。
  var DIV_END_Y = 20;                              // 左下接点 |y|
  var A = { x: -Math.sqrt(R * R - DIV_END_Y * DIV_END_Y), y: DIV_END_Y };   // 左下接点
  var B = { x: Math.sqrt(R * R - DIV_END_Y * DIV_END_Y), y: -DIV_END_Y };   // 右上交点（背面遮挡切口）

  // 轨道环：倾斜椭圆（a : b = 1.6 : 0.6），恰好穿过 A、B 两点。
  // 绕 z 轴旋转角由几何解出，约 +18.8°，形成明显透视与前后遮挡。
  var ORBIT = { a: 160, b: 60, rot: 0, width: 9.5 };
  (function solveOrbitRotation() {
    var r = Math.hypot(B.x, B.y);
    var phi = Math.atan2(B.y, B.x);
    var ab = ORBIT.a * ORBIT.b / r;
    var s2 = (ab * ab - ORBIT.b * ORBIT.b) / (ORBIT.a * ORBIT.a - ORBIT.b * ORBIT.b);
    var delta = Math.asin(Math.sqrt(clamp01(s2)));
    ORBIT.rot = phi + delta;   // ≈ +18.8°
  })();

  function orbitParam(px, py) {
    var c = Math.cos(ORBIT.rot), s = Math.sin(ORBIT.rot);
    var xp = px * c + py * s;
    var yp = -px * s + py * c;
    return Math.atan2(yp / ORBIT.b, xp / ORBIT.a);
  }
  var ORBIT_U0 = orbitParam(B.x, B.y);    // 右上交点参数
  var ORBIT_UA = ORBIT_U0 + Math.PI;       // 左下接点 A
  var ORBIT_UC2 = -ORBIT_U0;               // 右下接点 C2（前沿穿球段的另一端）
  var ORBIT_U3 = ORBIT_UA + (ORBIT_UC2 - ORBIT_U0);  // 左上交点（背面遮挡切口）
  var C2 = orbitPoint(ORBIT_UC2);
  var DIV_SPAN = ORBIT_UA - ORBIT_UC2;     // 分界弧的参数跨度 ≈ 1.139 rad
  var ORBIT_TAPER = 0.30;                  // 端部收锋长度（弧度）

  // 文字
  var FONT_STACK = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Hiragino Sans GB","Noto Sans SC","Source Han Sans SC","Inter","Helvetica Neue",Arial,sans-serif';
  var TEXT = {
    line1: '破晓出品',
    line2: '休闲创新',
    size1: 34,
    size2: 29,
    weight1: 600,
    weight2: 500,
    track1: 1.2,
    track2: 4.2,
    gap: 13,          // 两行文字墨迹间距
    columnGap: 46     // 标志与文字的水平间距
  };

  /* ------------------------------------------------------------------ *
   * 时间轴（基准 3200ms，按 duration 等比缩放）
   * ------------------------------------------------------------------ */
  var BASE = 3200;
  var TL = {
    enter: [0, 420],       // 黑球出现
    sweep: [420, 1000],    // 光束沿分半弧线划过
    flood: [1000, 1240],   // 上半球变亮白
    halo: [1400, 2320],    // 光环绕出一整圈并首尾相接
    text: [2400, 2880],    // 两行文字浮现
    hold: [2880, 3200]     // 定格
  };
  var PHASES = [
    { key: 'enter', label: '黑球出现', start: 0, end: 420 },
    { key: 'sweep', label: '光芒划过', start: 420, end: 1000 },
    { key: 'flood', label: '分半成光', start: 1000, end: 1240 },
    { key: 'halo', label: '光环闭合', start: 1400, end: 2320 },
    { key: 'text', label: '文字浮现', start: 2400, end: 2880 },
    { key: 'hold', label: '定格收尾', start: 2880, end: 3200 }
  ];

  /* ------------------------------------------------------------------ *
   * 几何辅助
   * ------------------------------------------------------------------ */
  function ellipseExtentX(rx, ry, rot) {
    return Math.hypot(rx * Math.cos(rot), ry * Math.sin(rot));
  }
  function ellipseExtentY(rx, ry, rot) {
    return Math.hypot(rx * Math.sin(rot), ry * Math.cos(rot));
  }

  // 轨道环端点收锋：主体线宽均匀，仅在贴近 A/C2 的一小段内收到与球体描边
  // 完全一致的宽度，使接缝没有台阶、断口或错位。
  function angularDist(u, center) {
    var d = Math.abs(u - center) % (Math.PI * 2);
    return Math.min(d, Math.PI * 2 - d);
  }
  function orbitPoint(u) {
    var c = Math.cos(ORBIT.rot), s = Math.sin(ORBIT.rot);
    var cu = Math.cos(u), su = Math.sin(u);
    return {
      x: ORBIT.a * cu * c - ORBIT.b * su * s,
      y: ORBIT.a * cu * s + ORBIT.b * su * c
    };
  }
  // 端部收锋权重：0 = 完全收细（贴 A/B），1 = 满宽
  function taperWeight(u, uA, uB, taper) {
    var d = Math.min(angularDist(u, uA), angularDist(u, uB));
    var k = clamp01(d / taper);
    return k * k * (3 - 2 * k);                  // smoothstep
  }
  function drawOrbitStroke(ctx, u0, u1, width, tipWidth, uA, uB, taper) {
    var N = Math.max(48, Math.ceil(Math.abs(u1 - u0) / 0.014));
    var left = [], right = [];
    var c = Math.cos(ORBIT.rot), s = Math.sin(ORBIT.rot);
    for (var i = 0; i <= N; i++) {
      var u = u0 + (u1 - u0) * (i / N);
      var cu = Math.cos(u), su = Math.sin(u);
      var x = ORBIT.a * cu * c - ORBIT.b * su * s;
      var y = ORBIT.a * cu * s + ORBIT.b * su * c;
      var dx = -ORBIT.a * su * c - ORBIT.b * cu * s;
      var dy = -ORBIT.a * su * s + ORBIT.b * cu * c;
      var len = Math.hypot(dx, dy) || 1;
      var nx = -dy / len, ny = dx / len;
      var hw = (tipWidth + (width - tipWidth) * taperWeight(u, uA, uB, taper)) / 2;
      left.push([x + nx * hw, y + ny * hw]);
      right.push([x - nx * hw, y - ny * hw]);
    }
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (var a = 1; a < left.length; a++) ctx.lineTo(left[a][0], left[a][1]);
    for (var b = right.length - 1; b >= 0; b--) ctx.lineTo(right[b][0], right[b][1]);
    ctx.closePath();
    ctx.fill();
  }

  /* ------------------------------------------------------------------ *
   * 文字工具（手动字距，避免依赖 ctx.letterSpacing）
   * ------------------------------------------------------------------ */
  function measureTracked(ctx, str, tracking) {
    var chars = Array.from(str), w = 0;
    for (var i = 0; i < chars.length; i++) w += ctx.measureText(chars[i]).width;
    return w + tracking * Math.max(0, chars.length - 1);
  }
  function fillTracked(ctx, str, x, y, tracking) {
    var chars = Array.from(str), cx = x;
    for (var i = 0; i < chars.length; i++) {
      ctx.fillText(chars[i], cx, y);
      cx += ctx.measureText(chars[i]).width + tracking;
    }
  }

  /* ------------------------------------------------------------------ *
   * 组件
   * ------------------------------------------------------------------ */
  function DawnLoading(target, options) {
    if (!(this instanceof DawnLoading)) return new DawnLoading(target, options);

    var el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el) throw new Error('DawnLoading: 找不到挂载容器');

    var opts = this.options = {
      duration: 3200,
      loop: true,
      autoplay: true,
      onComplete: null,
      padding: 0.84,     // 视觉安全边距（占容器短边比例）
      scale: 1,          // 额外缩放倍数
      text: true         // 是否显示文字
    };
    for (var k in options) if (Object.prototype.hasOwnProperty.call(options, k)) opts[k] = options[k];

    this.container = el;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'dawn-loading__canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d');

    var pos = window.getComputedStyle(el).position;
    if (pos === 'static') el.style.position = 'relative';
    el.classList.add('dawn-loading');

    var cs = this.canvas.style;
    cs.display = 'block';
    cs.width = '100%';
    cs.height = '100%';
    cs.background = PAPER;
    el.appendChild(this.canvas);

    this._time = 0;
    this._playing = false;
    this._raf = 0;
    this._last = 0;
    this._cycle = 0;
    this._view = null;
    this._metrics = null;
    this._completed = false;

    this._boundTick = this._tick.bind(this);
    this._boundResize = this._resize.bind(this);

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(this._boundResize);
      this._ro.observe(el);
    } else {
      window.addEventListener('resize', this._boundResize);
    }
    // 入口动画 / 字体加载完成后重绘
    this._resize();
    this._measure();
    if (document.fonts && document.fonts.ready) {
      var self = this;
      document.fonts.ready.then(function () { self._measure(); self._draw(); });
    }
    this._draw();

    if (opts.autoplay) this.play();
  }

  DawnLoading.VERSION = '1.0.0';
  DawnLoading.TIMELINE = PHASES.map(function (p) { return { key: p.key, label: p.label, start: p.start, end: p.end }; });
  DawnLoading.BASE_DURATION = BASE;

  DawnLoading.prototype = {
    constructor: DawnLoading,

    /* ---------------- 播放控制 ---------------- */
    play: function () {
      if (this._playing) return this;
      this._playing = true;
      this._completed = false;
      this._last = 0;
      this._raf = requestAnimationFrame(this._boundTick);
      return this;
    },

    pause: function () {
      if (!this._playing) return this;
      this._playing = false;
      cancelAnimationFrame(this._raf);
      this._raf = 0;
      return this;
    },

    replay: function () {
      this._time = 0;
      this._completed = false;
      this._draw();
      return this.play();
    },

    seek: function (ms) {
      this._time = clamp(Number(ms) || 0, 0, this.options.duration);
      this._completed = false;
      this._draw();
      return this;
    },

    getTime: function () { return this._time; },
    isPlaying: function () { return this._playing; },

    setDuration: function (ms) {
      this.options.duration = Math.max(600, Number(ms) || 3200);
      if (this._time > this.options.duration) this._time = this.options.duration;
      this._draw();
      return this;
    },

    setLoop: function (on) {
      this.options.loop = !!on;
      this._draw();
      return this;
    },

    setText: function (on) {
      this.options.text = !!on;
      this._draw();
      return this;
    },

    destroy: function () {
      this.pause();
      if (this._ro) this._ro.disconnect();
      else window.removeEventListener('resize', this._boundResize);
      if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
      this.container.classList.remove('dawn-loading');
    },

    /* ---------------- 内部 ---------------- */
    _tick: function (now) {
      if (!this._playing) return;
      if (!this._last) this._last = now;
      var dt = now - this._last;
      this._last = now;
      var d = this.options.duration;

      this._time += dt;
      if (this._time >= d) {
        if (this.options.loop) {
          this._time = this._time % d;
          this._cycle++;
          if (typeof this.options.onComplete === 'function') this.options.onComplete(this._cycle);
        } else {
          this._time = d;
          this._playing = false;
          this._draw();
          if (!this._completed) {
            this._completed = true;
            if (typeof this.options.onComplete === 'function') this.options.onComplete(1);
          }
          return;
        }
      }
      this._draw();
      this._raf = requestAnimationFrame(this._boundTick);
    },

    _resize: function () {
      var rect = this.container.getBoundingClientRect();
      var w = Math.max(1, Math.round(rect.width));
      var h = Math.max(1, Math.round(rect.height));
      var dpr = Math.min(window.devicePixelRatio || 1, 3);
      var pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (this.canvas.width !== pw || this.canvas.height !== ph) {
        this.canvas.width = pw;
        this.canvas.height = ph;
      }
      this._view = { w: w, h: h, dpr: dpr };
      this._draw();
    },

    // 在"设计单位"下测量文字与整体包围盒，计算等比缩放
    _measure: function () {
      var ctx = this.ctx;
      ctx.font = TEXT.weight1 + ' ' + TEXT.size1 + 'px ' + FONT_STACK;
      var m1 = ctx.measureText(TEXT.line1);
      var w1 = measureTracked(ctx, TEXT.line1, TEXT.track1);
      ctx.font = TEXT.weight2 + ' ' + TEXT.size2 + 'px ' + FONT_STACK;
      var m2 = ctx.measureText(TEXT.line2);
      var w2 = measureTracked(ctx, TEXT.line2, TEXT.track2);

      var ink1 = m1.actualBoundingBoxAscent + m1.actualBoundingBoxDescent;
      var ink2 = m2.actualBoundingBoxAscent + m2.actualBoundingBoxDescent;

      ctx.font = TEXT.weight1 + ' ' + TEXT.size1 + 'px ' + FONT_STACK;
      var a1 = ctx.measureText(TEXT.line1).actualBoundingBoxAscent;
      ctx.font = TEXT.weight2 + ' ' + TEXT.size2 + 'px ' + FONT_STACK;
      var a2 = ctx.measureText(TEXT.line2).actualBoundingBoxAscent;

      var textW = Math.max(w1, w2);
      var blockH = ink1 + TEXT.gap + ink2;
      var top = -blockH / 2;

      // 轨道环与球体轮廓的外包围
      var orbitRight = ellipseExtentX(ORBIT.a, ORBIT.b, ORBIT.rot) + ORBIT.width / 2;
      var orbitTop = ellipseExtentY(ORBIT.a, ORBIT.b, ORBIT.rot) + ORBIT.width / 2;
      var logoLeft = Math.min(-orbitRight, -R - BALL_LINE / 2);
      var logoRight = Math.max(orbitRight, R + BALL_LINE / 2);
      var logoTop = Math.max(orbitTop, R + BALL_LINE / 2);

      var textX = logoRight + TEXT.columnGap;
      var bboxLeft = logoLeft;
      var bboxRight = this.options.text ? textX + textW : logoRight;
      var bboxW = bboxRight - bboxLeft;
      var bboxH = Math.max(logoTop * 2, blockH);

      this._metrics = {
        textW: textW,
        textX: textX,
        bboxW: bboxW,
        bboxH: bboxH,
        shiftX: -(bboxLeft + bboxRight) / 2,
        line1Baseline: top + a1,
        line2Baseline: top + ink1 + TEXT.gap + a2,
        line1W: w1,
        line2W: w2
      };
    },

    _draw: function () {
      var ctx = this.ctx, v = this._view, m = this._metrics;
      if (!v || !m) return;

      var opts = this.options;
      var d = opts.duration;
      // 归一化到基准时间轴，保证任意时长下节奏一致
      var b = (this._time / d) * BASE;
      b = clamp(b, 0, BASE);

      // 画布像素尺寸自适应
      var scale = Math.min(
        (v.w * opts.padding) / m.bboxW,
        (v.h * opts.padding) / m.bboxH
      ) * opts.scale;
      if (!isFinite(scale) || scale <= 0) scale = 1;

      // 清空为纯白（覆盖整个位图，杜绝透明灰边）
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

      // 循环模式：结尾淡出、开头淡入，避免生硬跳帧
      var ga = 1;
      if (opts.loop) {
        // 只有循环播放时才做淡入淡出；单次播放/导出保持全程不透明，
        // 确保任何一帧都不出现半透明灰阶。
        var fadeOut = progress(b, BASE - 170, BASE);
        var fadeIn = progress(b, 0, 140);
        ga = clamp(fadeIn, 0, 1) * (1 - fadeOut);
      }

      // 前半段让标志留在画面正中；文字浮现时整组缓慢落到"标志 + 文字"的
      // 最终构图中心，避免黑球长时间偏在画面左侧。
      var shiftT = easeInOutCubic(progress(b, TL.text[0], TL.text[1] + 20));
      ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
      ctx.translate(v.w / 2 + m.shiftX * shiftT * scale, v.h / 2);
      ctx.scale(scale, scale);
      ctx.globalAlpha = ga;

      /* ---------- 1. 黑球出现 ---------- */
      var pe = progress(b, TL.enter[0], TL.enter[1]);
      var ballScale = 0.84 + 0.16 * easeOutBack(pe);

      // 黑球本体
      ctx.save();
      ctx.scale(ballScale, ballScale);
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
      ctx.restore();

      /* ---------- 2. 光芒划过（沿分半弧线的彗星） ---------- */
      var ps = progress(b, TL.sweep[0], TL.sweep[1]);
      var cometFade = 1 - progress(b, TL.sweep[1], TL.sweep[1] + 280);
      if (ps > 0 && cometFade > 0.001) {
        var head = clamp01(easeInOutCubic(ps));
        this._drawComet(ctx, head, ga * cometFade);
      }

      /* ---------- 3. 弧线分半，上半球变亮白 ---------- */
      var pf = progress(b, TL.flood[0], TL.flood[1]);
      if (pf > 0) {
        var fa = easeOutCubic(pf);

        // 上半球整体亮起：下边界就是轨道椭圆的前沿穿球段（A → C2），
        // 与轨道环共用同一条曲线，切线/曲率完全一致。
        // 上缘弧比球半径多 2 个单位，完全盖住黑球的抗锯齿边缘。
        ctx.save();
        ctx.globalAlpha = ga * fa;
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.ellipse(0, 0, ORBIT.a, ORBIT.b, ORBIT.rot, ORBIT_UA, ORBIT_UC2, true);
        ctx.arc(0, 0, R + 2, Math.atan2(C2.y, C2.x), Math.atan2(A.y, A.x), true);
        ctx.closePath();
        ctx.fillStyle = PAPER;
        ctx.fill();
        ctx.restore();

        // 分界线上的一瞬柔光（限制在球体内）
        var bloom = Math.sin(Math.PI * clamp01(pf));
        if (bloom > 0.001) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(0, 0, R, 0, Math.PI * 2);
          ctx.clip();
          var grd = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.95);
          grd.addColorStop(0, 'rgba(255,255,255,' + (0.24 * bloom) + ')');
          grd.addColorStop(0.55, 'rgba(255,255,255,' + (0.10 * bloom) + ')');
          grd.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.globalAlpha = ga;
          ctx.fillStyle = grd;
          ctx.beginPath();
          ctx.arc(0, 0, R, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      /* ---------- 4. 轨道环：A 起笔，绕到背面，C2 收笔 ---------- */
      // 分界线的两端就是轨道与球缘的两个下侧交点（A、C2）；环从 A 沿左弧
      // 滑出，经背面（球体遮挡）后从右上交点回到 C2，与分界弧无缝闭合。
      var ph = progress(b, TL.halo[0], TL.halo[1]);
      if (ph > 0) {
        var he = easeInOutCubic(ph);
        var pulse = Math.sin(Math.PI * progress(b, TL.halo[1] - 160, TL.halo[1] + 160));
        var uA = ORBIT_UA;
        var uB = ORBIT_U0;
        var uC2 = ORBIT_UC2;
        var uC3 = ORBIT_U3;
        var segLen = uC3 - uA;               // 两段可见弧长度相等
        var drawn = segLen * 2 * he;
        var s1 = Math.min(drawn, segLen);
        var s2 = Math.max(0, drawn - segLen);

        ctx.save();
        ctx.beginPath();
        ctx.rect(-600, -600, 1200, 1200);
        ctx.moveTo(R, 0);
        ctx.arc(0, 0, R, 0, Math.PI * 2, true);
        ctx.clip('evenodd');                 // 挖去球体，形成前后遮挡
        ctx.globalAlpha = ga;
        ctx.fillStyle = INK;
        var w = ORBIT.width * (1 + 0.12 * Math.max(0, pulse));
        // 贴住 A/C2 的端部收锋到 BALL_LINE，与球体描边同宽 → 接缝无台阶。
        if (s1 > 0.0003) {
          drawOrbitStroke(ctx, uA, uA + s1, w, BALL_LINE, uA, uC2, ORBIT_TAPER);
        }
        if (s2 > 0.0003) {
          drawOrbitStroke(ctx, uB + Math.PI * 2, uB + Math.PI * 2 + s2,
                          w, BALL_LINE, uA, uC2, ORBIT_TAPER);
        }
        // 生长中的环头做圆头收口，避免出现生硬的平切口。
        if (drawn < segLen * 2 - 1e-6) {
          var uHead = drawn <= segLen ? uA + s1 : uB + Math.PI * 2 + s2;
          var pHead = orbitPoint(uHead);
          var rHead = (BALL_LINE + (w - BALL_LINE) * taperWeight(uHead, uA, uC2, ORBIT_TAPER)) / 2;
          ctx.beginPath();
          ctx.arc(pHead.x, pHead.y, rHead, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      /* ---------- 4.5 球体轮廓线 ---------- */
      // 黑球阶段就已存在（黑对黑不可见），分半后保留，
      // 让上半变白后球体轮廓依然清晰；同时盖住轨道在球缘的裁切边，衔接无缝。
      ctx.save();
      ctx.scale(ballScale, ballScale);
      ctx.globalAlpha = ga;
      ctx.strokeStyle = INK;
      ctx.lineWidth = BALL_LINE;
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      /* ---------- 5. 文字浮现 ---------- */
      if (opts.text && b >= TL.text[0]) {
        var pt = progress(b, TL.text[0], TL.text[1]);
        this._drawText(ctx, pt, ga);
      }

      ctx.globalAlpha = 1;
    },

    _drawComet: function (ctx, head, ga) {
      if (head <= 0) return;
      var N = 26;
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, R, 0, Math.PI * 2);
      ctx.clip();

      // 头部位置沿轨道前沿穿球段（A → C2）推进，与分界线是同一条曲线
      var h = orbitPoint(ORBIT_UA - DIV_SPAN * head);

      // 尾迹：沿扫过路径由暗到亮
      var s0 = orbitPoint(ORBIT_UA);
      var trail = ctx.createLinearGradient(s0.x, s0.y, h.x, h.y);
      trail.addColorStop(0, 'rgba(255,255,255,0.02)');
      trail.addColorStop(0.55, 'rgba(255,255,255,0.22)');
      trail.addColorStop(1, 'rgba(255,255,255,0.85)');
      ctx.globalAlpha = ga;
      ctx.strokeStyle = trail;
      ctx.lineWidth = 3.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (var i = 0; i <= N; i++) {
        var p = orbitPoint(ORBIT_UA - DIV_SPAN * head * (i / N));
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();

      // 前端亮段
      var from = Math.max(0, head - 0.22);
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 5.4;
      ctx.beginPath();
      for (var j = 0; j <= N; j++) {
        var q = orbitPoint(ORBIT_UA - DIV_SPAN * (from + (head - from) * (j / N)));
        if (j === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();

      // 头部光晕（收紧，避免发灰）
      var g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 30);
      g.addColorStop(0, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.28, 'rgba(255,255,255,0.34)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = ga;
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(h.x, h.y, 30, 0, Math.PI * 2);
      ctx.fill();

      // 高亮核心
      ctx.fillStyle = 'rgba(255,255,255,1)';
      ctx.beginPath();
      ctx.arc(h.x, h.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },

    _drawText: function (ctx, p, ga) {
      var m = this._metrics;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = TEXT_INK;

      // 上行
      var e1 = easeOutCubic(clamp01(p / 0.72));
      if (e1 > 0) {
        ctx.globalAlpha = ga * e1;
        ctx.font = TEXT.weight1 + ' ' + TEXT.size1 + 'px ' + FONT_STACK;
        fillTracked(ctx, TEXT.line1, m.textX, m.line1Baseline + (1 - e1) * 10, TEXT.track1);
      }

      // 下行（错峰）
      var e2 = easeOutCubic(clamp01((p - 0.18) / 0.72));
      if (e2 > 0) {
        ctx.globalAlpha = ga * e2;
        ctx.font = TEXT.weight2 + ' ' + TEXT.size2 + 'px ' + FONT_STACK;
        fillTracked(ctx, TEXT.line2, m.textX, m.line2Baseline + (1 - e2) * 10, TEXT.track2);
      }
      ctx.globalAlpha = ga;
    }
  };

  global.DawnLoading = DawnLoading;
  if (typeof module !== 'undefined' && module.exports) module.exports = DawnLoading;
})(typeof window !== 'undefined' ? window : this);
