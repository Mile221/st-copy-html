// 复制小剧场 / HTML：支持自定义多标签 + 一次性复制全部 / 一个个无缝复制
(() => {
    // 按钮位置：RIGHT 调大往左移，BOTTOM 调大往上移
    const RIGHT = '76px';
    const BOTTOM = '4px';
    const CLS = 'st-copy-snow';
    const EXT_KEY = 'st-copy-html';
    const STORAGE_KEY = 'st_copy_html_config_v2';

    const DEFAULT_CONFIG = {
        tags: [
            { id: 'snow', pattern: 'snow', enabled: true },
        ],
        mode: 'all', // 'all' = 一次性复制全部选中标签 | 'step' = 一个个无缝复制
        keepWrapper: true, // 复制时保留外层标签
    };

    let config = loadConfig();
    let queueState = {
        mesId: null,
        items: [],
        index: -1,
    };

    /* ================= 配置持久化 ================= */

    function cloneDefault() {
        return {
            tags: DEFAULT_CONFIG.tags.map(t => ({ ...t })),
            mode: DEFAULT_CONFIG.mode,
            keepWrapper: DEFAULT_CONFIG.keepWrapper,
        };
    }

    function sanitizeConfig(raw) {
        if (!raw || typeof raw !== 'object') return cloneDefault();
        const tags = Array.isArray(raw.tags)
            ? raw.tags
                .filter(t => t && typeof t.pattern === 'string' && t.pattern.trim())
                .map(t => ({
                    id: String(t.id || t.pattern.trim().toLowerCase()),
                    pattern: t.pattern.trim(),
                    enabled: t.enabled !== false,
                }))
            : cloneDefault().tags;
        return {
            tags,
            mode: raw.mode === 'step' ? 'step' : 'all',
            keepWrapper: raw.keepWrapper !== false,
        };
    }

    function loadConfig() {
        try {
            const ctx = window.SillyTavern?.getContext?.();
            if (ctx?.extensionSettings?.[EXT_KEY]) {
                return sanitizeConfig(ctx.extensionSettings[EXT_KEY]);
            }
        } catch { /* ignore */ }

        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved) return sanitizeConfig(JSON.parse(saved));
        } catch { /* ignore */ }

        return cloneDefault();
    }

    function saveConfig() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
        } catch { /* ignore */ }

        try {
            const ctx = window.SillyTavern?.getContext?.();
            if (ctx?.extensionSettings) {
                ctx.extensionSettings[EXT_KEY] = JSON.parse(JSON.stringify(config));
                ctx.saveSettingsDebounced?.();
            }
        } catch { /* ignore */ }
    }

    /* ================= 标签解析与提取 ================= */

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeRegex(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    // 支持输入：snow / <snow> / <snow></snow> / div.card / <div class="card box" id="a">
    function parseInputToPatterns(rawInput) {
        const text = String(rawInput || '').trim();
        if (!text) return [];

        const chunks = text.includes('<')
            ? text.split(/[,，]+/)
            : text.split(/[,，\s]+/);

        const results = [];
        for (const chunk of chunks) {
            const s = chunk.trim();
            if (!s) continue;

            if (s.startsWith('<')) {
                const m = s.match(/^<\/?\s*([^\s/>]+)([^>]*)>?/);
                if (!m) continue;
                const tagName = m[1];
                const attrs = m[2] || '';
                const idM = attrs.match(/\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
                const clsM = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
                const idVal = idM ? (idM[1] ?? idM[2] ?? idM[3] ?? '').trim() : '';
                const clsVals = clsM
                    ? (clsM[1] ?? clsM[2] ?? clsM[3] ?? '').trim().split(/\s+/).filter(Boolean)
                    : [];
                let normalized = tagName;
                if (idVal) normalized += `#${idVal}`;
                if (clsVals.length) normalized += `.${clsVals.join('.')}`;
                results.push(normalized);
            } else {
                const cleaned = s.replace(/[<>]/g, '').trim();
                if (cleaned) results.push(cleaned);
            }
        }
        return results;
    }

    function parseRule(pattern) {
        const p = pattern.trim();
        const tagMatch = p.match(/^([^\s.#\[]+)/);
        if (!tagMatch) return null;
        const tagName = tagMatch[1];
        const idMatch = p.match(/#([^\s.#\[]+)/);
        const classes = [...p.matchAll(/\.([^\s.#\[]+)/g)].map(m => m[1]);
        return {
            pattern: p,
            tagName,
            id: idMatch ? idMatch[1] : null,
            classes,
        };
    }

    function matchesRuleAttrs(openTagStr, rule) {
        if (rule.id) {
            const m = openTagStr.match(/\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
            const val = m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
            if (val !== rule.id) return false;
        }
        if (rule.classes.length) {
            const m = openTagStr.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
            const val = m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
            const classSet = new Set(val.split(/\s+/).filter(Boolean));
            for (const c of rule.classes) {
                if (!classSet.has(c)) return false;
            }
        }
        return true;
    }

    function makePreview(inner) {
        const readable = inner
            .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
        const base = readable || inner.replace(/\s+/g, ' ').trim();
        return base.length > 26 ? `${base.slice(0, 26)}…` : base;
    }

    function extractByRule(text, rule, keepWrapper) {
        const escapedTag = escapeRegex(rule.tagName);
        const tokenRe = new RegExp(`<(\\/)?${escapedTag}(?=[\\s>/])([^>]*)>`, 'gi');
        const results = [];

        let depth = 0;
        let active = false;
        let startIdx = -1;
        let openTagEnd = -1;
        let m;

        while ((m = tokenRe.exec(text)) !== null) {
            const full = m[0];
            const isClose = Boolean(m[1]);
            const attrs = m[2] || '';
            const isSelfClosing = !isClose && /\/\s*$/.test(attrs);

            if (!isClose) {
                if (isSelfClosing) continue;
                if (!active) {
                    if (matchesRuleAttrs(full, rule)) {
                        active = true;
                        depth = 1;
                        startIdx = m.index;
                        openTagEnd = m.index + full.length;
                    }
                } else {
                    depth++;
                }
            } else if (active) {
                depth--;
                if (depth === 0) {
                    const inner = text.slice(openTagEnd, m.index);
                    if (inner.trim()) {
                        results.push({
                            start: startIdx,
                            end: m.index + full.length,
                            tag: rule.pattern,
                            content: keepWrapper
                                ? text.slice(startIdx, m.index + full.length)
                                : inner.trim(),
                            preview: makePreview(inner),
                        });
                    }
                    active = false;
                    startIdx = -1;
                    openTagEnd = -1;
                }
            }
        }

        // 标签没闭合（比如回复被截断）时，取到结尾
        if (active && startIdx !== -1) {
            const inner = text.slice(openTagEnd);
            if (inner.trim()) {
                results.push({
                    start: startIdx,
                    end: text.length,
                    tag: rule.pattern,
                    content: keepWrapper
                        ? text.slice(startIdx).trim()
                        : inner.trim(),
                    preview: makePreview(inner),
                });
            }
        }

        return results;
    }

    function extractAll(source) {
        const enabledTags = config.tags.filter(t => t.enabled);
        if (!enabledTags.length) return { items: [], noEnabledTags: true };

        // 过滤思维链
        const text = String(source || '').replace(/<(think|thinking)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
        const rawMatches = [];

        for (const tagItem of enabledTags) {
            const rule = parseRule(tagItem.pattern);
            if (!rule) continue;
            rawMatches.push(...extractByRule(text, rule, config.keepWrapper));
        }

        // 按原文顺序排序（同起点时外层优先）
        rawMatches.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

        // 去除被已匹配外层完整包含的重复片段
        const deduped = [];
        for (const item of rawMatches) {
            const covered = deduped.some(prev => item.start >= prev.start && item.end <= prev.end);
            if (!covered) deduped.push(item);
        }

        return { items: deduped, noEnabledTags: false };
    }

    /* ================= 剪贴板复制 ================= */

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.readOnly = true;
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            ta.setSelectionRange(0, text.length);
            const ok = document.execCommand('copy');
            ta.remove();
            if (!ok) throw new Error('copy failed');
        }
    }

    /* ================= 数据操作 ================= */

    function addTagsFromInput(rawInput) {
        const patterns = parseInputToPatterns(rawInput);
        if (!patterns.length) {
            toastr.info('请输入标签名，例如 snow、details 或 div.card');
            return false;
        }

        let addedCount = 0;
        let enabledExisting = 0;

        for (const p of patterns) {
            const existing = config.tags.find(t => t.pattern.toLowerCase() === p.toLowerCase());
            if (existing) {
                if (!existing.enabled) {
                    existing.enabled = true;
                    enabledExisting++;
                }
            } else {
                config.tags.push({
                    id: `${p.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    pattern: p,
                    enabled: true,
                });
                addedCount++;
            }
        }

        saveConfig();
        renderAllSettingsUI();

        if (addedCount > 0) {
            toastr.success(`已添加 ${addedCount} 个标签`);
        } else if (enabledExisting > 0) {
            toastr.info('标签已存在，已为你勾选');
        } else {
            toastr.info('该标签已在列表中');
        }
        return true;
    }

    function toggleTag(id) {
        const target = config.tags.find(t => t.id === id);
        if (!target) return;
        target.enabled = !target.enabled;
        saveConfig();
        renderAllSettingsUI();
    }

    function removeTag(id) {
        config.tags = config.tags.filter(t => t.id !== id);
        saveConfig();
        renderAllSettingsUI();
    }

    function setAllTagsEnabled(enabled) {
        config.tags.forEach(t => { t.enabled = enabled; });
        saveConfig();
        renderAllSettingsUI();
    }

    function setMode(mode) {
        config.mode = mode === 'step' ? 'step' : 'all';
        if (config.mode === 'all') closeQueueBar();
        saveConfig();
        renderAllSettingsUI();
    }

    function setKeepWrapper(keep) {
        config.keepWrapper = Boolean(keep);
        saveConfig();
        renderAllSettingsUI();
    }

    /* ================= 悬浮逐段复制条 ================= */

    function closeQueueBar() {
        queueState = { mesId: null, items: [], index: -1 };
        $('#st-copy-queue-bar').remove();
    }

    async function copyQueueIndex(targetIdx) {
        const { items } = queueState;
        if (!items.length || targetIdx < 0 || targetIdx >= items.length) return;
        const item = items[targetIdx];
        try {
            await copyText(item.content);
            queueState.index = targetIdx;
            renderQueueBar();
            const isLast = targetIdx === items.length - 1;
            toastr.success(
                isLast
                    ? `已复制第 ${targetIdx + 1}/${items.length} 段（最后一段）`
                    : `已复制第 ${targetIdx + 1}/${items.length} 段（<${item.tag}>）`,
                '',
                { escapeHtml: true }
            );
        } catch {
            toastr.error('复制失败，请检查浏览器的剪贴板权限');
        }
    }

    function renderQueueBar() {
        const { items, index } = queueState;
        if (!items.length || index < 0) {
            $('#st-copy-queue-bar').remove();
            return;
        }

        const total = items.length;
        const cur = items[index];
        const isLast = index >= total - 1;

        const html = `
            <div id="st-copy-queue-bar" class="st-copy-queue-bar">
                <div class="st-cq-top">
                    <div class="st-cq-meta" title="点击重新复制当前段">
                        <span class="st-cq-badge">${index + 1}/${total}</span>
                        <span class="st-cq-tag">&lt;${escHtml(cur.tag)}&gt;</span>
                        <span class="st-cq-preview">${escHtml(cur.preview || 'HTML 片段')}</span>
                    </div>
                    <button type="button" class="st-cq-icon-btn st-cq-close" title="关闭">
                        <i class="fa-solid fa-xmark"></i>
                    </button>
                </div>
                <div class="st-cq-actions">
                    <button type="button" class="st-cq-btn st-cq-prev" ${index <= 0 ? 'disabled' : ''} title="复制上一段">
                        <i class="fa-solid fa-chevron-left"></i> 上一段
                    </button>
                    ${isLast
                        ? `<button type="button" class="st-cq-btn st-cq-restart" title="从第 1 段重新复制">
                               <i class="fa-solid fa-rotate-left"></i> 重来
                           </button>
                           <button type="button" class="st-cq-btn st-cq-primary st-cq-done">
                               <i class="fa-solid fa-check"></i> 全部完成
                           </button>`
                        : `<button type="button" class="st-cq-btn st-cq-primary st-cq-next">
                               复制下一个 (${index + 2}/${total}) <i class="fa-solid fa-chevron-right"></i>
                           </button>`
                    }
                </div>
            </div>
        `;

        const $existing = $('#st-copy-queue-bar');
        if ($existing.length) {
            $existing.replaceWith(html);
        } else {
            $('body').append(html);
        }
    }

    /* ================= 设置面板 & 快捷弹窗 UI ================= */

    function buildSettingsBodyHtml(prefix) {
        const enabledCount = config.tags.filter(t => t.enabled).length;
        const chipsHtml = config.tags.length
            ? config.tags.map(t => `
                <div class="st-ch-chip ${t.enabled ? 'is-active' : ''}" data-tag-id="${escHtml(t.id)}">
                    <span class="st-ch-chip-toggle" title="点击切换选中状态">
                        <i class="fa-solid ${t.enabled ? 'fa-square-check' : 'fa-square'}"></i>
                        <span class="st-ch-chip-text">&lt;${escHtml(t.pattern)}&gt;</span>
                    </span>
                    <span class="st-ch-chip-del" data-del-id="${escHtml(t.id)}" title="删除此标签">
                        <i class="fa-solid fa-xmark"></i>
                    </span>
                </div>
            `).join('')
            : `<div class="st-ch-empty">暂无标签，请在下方添加（如 snow）</div>`;

        return `
            <div class="st-ch-panel" data-prefix="${prefix}">
                <div class="st-ch-section">
                    <div class="st-ch-label">复制模式</div>
                    <div class="st-ch-mode-group">
                        <button type="button" class="st-ch-mode-btn ${config.mode === 'all' ? 'is-active' : ''}" data-mode="all">
                            <span class="st-ch-mode-title">① 一次性复制全部</span>
                            <span class="st-ch-mode-desc">合并复制所有已选标签</span>
                        </button>
                        <button type="button" class="st-ch-mode-btn ${config.mode === 'step' ? 'is-active' : ''}" data-mode="step">
                            <span class="st-ch-mode-title">② 一个个无缝复制</span>
                            <span class="st-ch-mode-desc">底部悬浮条一键切下一段</span>
                        </button>
                    </div>
                </div>

                <div class="st-ch-section">
                    <div class="st-ch-label-row">
                        <span class="st-ch-label">自定义标签（已选 ${enabledCount}/${config.tags.length}）</span>
                        ${config.tags.length > 1 ? `
                            <span class="st-ch-mini-actions">
                                <a href="javascript:void(0)" class="st-ch-select-all">全选</a>
                                <span>/</span>
                                <a href="javascript:void(0)" class="st-ch-select-none">清空</a>
                            </span>
                        ` : ''}
                    </div>
                    <div class="st-ch-chips">${chipsHtml}</div>
                    <div class="st-ch-add-row">
                        <input type="text" class="text_pole st-ch-input" placeholder="标签名，如 snow、details、div.card" />
                        <button type="button" class="menu_button st-ch-add-btn">添加</button>
                    </div>
                    <div class="st-ch-hint">支持普通标签、带类名 <code>div.card</code>，或直接粘贴 <code>&lt;div class="card"&gt;</code>；可用逗号一次添加多个。</div>
                </div>

                <div class="st-ch-section st-ch-footer-opt">
                    <label class="checkbox_label st-ch-checkbox">
                        <input type="checkbox" class="st-ch-keep-wrapper" ${config.keepWrapper ? 'checked' : ''} />
                        <span>复制时保留外层标签（如 &lt;snow&gt;...&lt;/snow&gt;）</span>
                    </label>
                </div>
            </div>
        `;
    }

    function renderAllSettingsUI() {
        const $drawerBody = $('#st-copy-html-drawer-body');
        if ($drawerBody.length) {
            const focusedInput = $drawerBody.find('.st-ch-input').val() || '';
            $drawerBody.html(buildSettingsBodyHtml('drawer'));
            if (focusedInput) $drawerBody.find('.st-ch-input').val(focusedInput);
        }

        const $modalBody = $('#st-copy-html-modal-body');
        if ($modalBody.length) {
            const focusedInput = $modalBody.find('.st-ch-input').val() || '';
            $modalBody.html(buildSettingsBodyHtml('modal'));
            if (focusedInput) $modalBody.find('.st-ch-input').val(focusedInput);
        }
    }

    function openQuickModal() {
        if ($('#st-copy-html-modal').length) {
            renderAllSettingsUI();
            return;
        }
        const modalHtml = `
            <div id="st-copy-html-modal" class="st-ch-modal-backdrop">
                <div class="st-ch-modal">
                    <div class="st-ch-modal-header">
                        <span><i class="fa-solid fa-copy"></i> 复制小剧场 / HTML 设置</span>
                        <button type="button" class="st-cq-icon-btn st-ch-modal-close" title="关闭">
                            <i class="fa-solid fa-xmark"></i>
                        </button>
                    </div>
                    <div id="st-copy-html-modal-body" class="st-ch-modal-body"></div>
                </div>
            </div>
        `;
        $('body').append(modalHtml);
        renderAllSettingsUI();
    }

    function closeQuickModal() {
        $('#st-copy-html-modal').remove();
    }

    function tryMountSettingsDrawer() {
        if ($('#st-copy-html-settings').length) return true;
        const host = $('#extensions_settings2').length
            ? $('#extensions_settings2')
            : $('#extensions_settings');
        if (!host.length) return false;

        host.append(`
            <div id="st-copy-html-settings" class="inline-drawer">
                <div class="inline-drawer-toggle inline-drawer-header">
                    <b>复制小剧场 / HTML</b>
                    <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
                </div>
                <div class="inline-drawer-content">
                    <div id="st-copy-html-drawer-body"></div>
                    <div class="st-ch-hint" style="margin-top:6px;">提示：在聊天界面长按（或右键）复制图标也可快捷呼出此设置。</div>
                </div>
            </div>
        `);
        renderAllSettingsUI();
        return true;
    }

    /* ================= 主复制逻辑 ================= */

    async function handleCopyClick(mesEl) {
        const id = Number(mesEl.getAttribute('mesid'));
        const source = SillyTavern.getContext().chat[id]?.mes ?? '';
        const { items, noEnabledTags } = extractAll(source);

        if (noEnabledTags) {
            toastr.warning('当前没有勾选任何标签，请先添加或勾选标签');
            openQuickModal();
            return;
        }

        if (!items.length) {
            const names = config.tags.filter(t => t.enabled).map(t => `<${t.pattern}>`).join('、');
            toastr.warning(`这条消息里没有匹配到 ${names}`, '', { escapeHtml: true });
            return;
        }

        // 模式 ①：一次性复制全部（或者只有 1 段时直接复制）
        if (config.mode === 'all' || items.length === 1) {
            closeQueueBar();
            try {
                await copyText(items.map(i => i.content).join('\n\n'));
                if (items.length === 1) {
                    toastr.success(`已复制 <${items[0].tag}> 小剧场`, '', { escapeHtml: true });
                } else {
                    toastr.success(`已一次性复制全部 ${items.length} 段内容`);
                }
            } catch {
                toastr.error('复制失败，请检查浏览器的剪贴板权限');
            }
            return;
        }

        // 模式 ②：一个个无缝复制
        const isSameMesInProgress =
            queueState.mesId === id &&
            queueState.items.length === items.length &&
            queueState.index >= 0 &&
            queueState.index < items.length - 1;

        if (isSameMesInProgress) {
            queueState.items = items;
            await copyQueueIndex(queueState.index + 1);
        } else {
            queueState = { mesId: id, items, index: -1 };
            await copyQueueIndex(0);
        }
    }

    /* ================= 样式注入 ================= */

    function injectStyles() {
        if ($('#st-copy-html-styles').length) return;
        $('head').append(`<style id="st-copy-html-styles">
            #chat .mes { position: relative; }
            #chat .mes[is_user="false"] { padding-bottom: 28px; }
            .${CLS} {
                position: absolute; right: ${RIGHT}; bottom: ${BOTTOM}; z-index: 10;
                padding: 4px; font-size: 1.1em; opacity: .45; cursor: pointer;
                user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
                transition: opacity .15s ease, transform .15s ease;
            }
            .${CLS}:hover { opacity: .9; }
            .${CLS}:active { transform: scale(.92); }
            .mes[is_user="true"] .${CLS} { display: none; }

            /* 设置面板与快捷弹窗通用样式 */
            .st-ch-panel { display: flex; flex-direction: column; gap: 12px; padding: 6px 2px; font-size: 13px; }
            .st-ch-section { display: flex; flex-direction: column; gap: 6px; }
            .st-ch-label-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
            .st-ch-label { font-weight: 600; opacity: .9; font-size: 12.5px; }
            .st-ch-mini-actions { font-size: 12px; opacity: .8; display: flex; gap: 6px; }
            .st-ch-mini-actions a { color: inherit; text-decoration: underline; }

            .st-ch-mode-group { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
            .st-ch-mode-btn {
                display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
                padding: 8px 10px; border-radius: 8px; cursor: pointer; text-align: left;
                background: rgba(128, 128, 128, .12);
                border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,.18));
                color: var(--SmartThemeBodyColor, inherit);
                transition: all .15s ease;
            }
            .st-ch-mode-btn.is-active {
                background: rgba(122, 162, 247, .2);
                border-color: var(--SmartThemeQuoteColor, #7aa2f7);
                box-shadow: 0 0 0 1px var(--SmartThemeQuoteColor, #7aa2f7) inset;
            }
            .st-ch-mode-title { font-weight: 600; font-size: 12.5px; }
            .st-ch-mode-desc { font-size: 11px; opacity: .72; line-height: 1.3; }

            .st-ch-chips { display: flex; flex-wrap: wrap; gap: 6px; }
            .st-ch-chip {
                display: inline-flex; align-items: center; gap: 6px;
                padding: 4px 8px; border-radius: 999px; font-size: 12px;
                background: rgba(128, 128, 128, .14);
                border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,.16));
                opacity: .68; transition: all .15s ease;
            }
            .st-ch-chip.is-active {
                opacity: 1;
                background: rgba(122, 162, 247, .22);
                border-color: var(--SmartThemeQuoteColor, #7aa2f7);
            }
            .st-ch-chip-toggle { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
            .st-ch-chip-text { font-family: monospace; word-break: break-all; }
            .st-ch-chip-del {
                display: inline-flex; align-items: center; justify-content: center;
                width: 16px; height: 16px; border-radius: 50%; cursor: pointer; opacity: .65;
            }
            .st-ch-chip-del:hover { opacity: 1; background: rgba(255, 80, 80, .25); }
            .st-ch-empty { font-size: 12px; opacity: .65; padding: 4px 0; }

            .st-ch-add-row { display: flex; gap: 6px; align-items: center; }
            .st-ch-input { flex: 1; min-width: 0; margin: 0 !important; padding: 6px 8px !important; font-size: 12.5px !important; }
            .st-ch-add-btn { margin: 0 !important; padding: 6px 12px !important; white-space: nowrap; flex-shrink: 0; }
            .st-ch-hint { font-size: 11.5px; opacity: .68; line-height: 1.45; }
            .st-ch-hint code { padding: 1px 4px; border-radius: 4px; background: rgba(128,128,128,.18); font-size: 11px; }
            .st-ch-checkbox { display: flex; align-items: center; gap: 6px; font-size: 12.5px; cursor: pointer; }

            /* 快捷设置弹窗 */
            .st-ch-modal-backdrop {
                position: fixed; inset: 0; z-index: 9999;
                background: rgba(0, 0, 0, .52); backdrop-filter: blur(4px);
                display: flex; align-items: center; justify-content: center; padding: 16px;
            }
            .st-ch-modal {
                width: 100%; max-width: 400px; max-height: 82vh; overflow-y: auto;
                border-radius: 14px; padding: 14px;
                background: var(--SmartThemeBlurTintColor, #1e1e24);
                color: var(--SmartThemeBodyColor, #ececec);
                border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,.18));
                box-shadow: 0 12px 32px rgba(0,0,0,.45);
            }
            .st-ch-modal-header {
                display: flex; align-items: center; justify-content: space-between;
                font-weight: 600; font-size: 14px; padding-bottom: 10px; margin-bottom: 6px;
                border-bottom: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,.14));
            }

            /* 底部悬浮逐段复制条 */
            .st-copy-queue-bar {
                position: fixed; left: 50%; bottom: 72px; transform: translateX(-50%);
                z-index: 9990; width: min(92vw, 390px);
                padding: 10px 12px; border-radius: 14px;
                background: var(--SmartThemeBlurTintColor, rgba(24, 24, 30, .94));
                color: var(--SmartThemeBodyColor, #f0f0f0);
                border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,.2));
                backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
                box-shadow: 0 8px 26px rgba(0, 0, 0, .38);
                display: flex; flex-direction: column; gap: 8px;
                font-size: 12.5px;
            }
            .st-cq-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
            .st-cq-meta {
                display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1;
                cursor: pointer; overflow: hidden;
            }
            .st-cq-badge {
                padding: 2px 7px; border-radius: 999px; font-weight: 700; font-size: 11.5px;
                background: var(--SmartThemeQuoteColor, #7aa2f7); color: #111; flex-shrink: 0;
            }
            .st-cq-tag {
                font-family: monospace; font-size: 11.5px; opacity: .9; flex-shrink: 0;
                padding: 1px 5px; border-radius: 5px; background: rgba(128,128,128,.2);
            }
            .st-cq-preview {
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
                opacity: .75; font-size: 12px;
            }
            .st-cq-icon-btn {
                border: none; background: transparent; color: inherit; opacity: .7;
                cursor: pointer; padding: 4px 6px; border-radius: 6px; line-height: 1;
            }
            .st-cq-icon-btn:hover { opacity: 1; background: rgba(128,128,128,.2); }

            .st-cq-actions { display: flex; align-items: center; gap: 8px; }
            .st-cq-btn {
                border: 1px solid var(--SmartThemeBorderColor, rgba(255,255,255,.18));
                background: rgba(128,128,128,.16); color: inherit;
                border-radius: 9px; padding: 7px 11px; font-size: 12.5px; font-weight: 500;
                cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
                transition: opacity .15s ease, transform .12s ease;
            }
            .st-cq-btn:active { transform: scale(.97); }
            .st-cq-btn:disabled { opacity: .38; cursor: not-allowed; }
            .st-cq-primary {
                flex: 1; font-weight: 600;
                background: var(--SmartThemeQuoteColor, #7aa2f7);
                border-color: transparent; color: #111;
            }
        </style>`);
    }

    /* ================= 初始化与事件绑定 ================= */

    jQuery(() => {
        injectStyles();

        const button = `<div class="${CLS} fa-solid fa-copy interactable" title="复制小剧场（长按或右键打开设置）" tabindex="0"></div>`;
        if (!$('#message_template .mes').find(`.${CLS}`).length) {
            $('#message_template .mes').append(button);
        }
        $('#chat .mes').each(function () {
            if (!$(this).find(`.${CLS}`).length) $(this).append(button);
        });

        // 挂载扩展设置面板（兼容加载时序）
        if (!tryMountSettingsDrawer()) {
            const ctx = window.SillyTavern?.getContext?.();
            ctx?.eventSource?.on?.('app_ready', tryMountSettingsDrawer);
            setTimeout(tryMountSettingsDrawer, 1000);
        }

        // 复制按钮：点击复制 / 长按或右键打开快捷设置
        let pressTimer = null;
        let longPressed = false;
        let startX = 0;
        let startY = 0;

        $(document).on('pointerdown', `.${CLS}`, function (e) {
            if (e.button === 2) return;
            longPressed = false;
            startX = e.clientX;
            startY = e.clientY;
            clearTimeout(pressTimer);
            pressTimer = setTimeout(() => {
                longPressed = true;
                openQuickModal();
            }, 450);
        });

        $(document).on('pointermove', `.${CLS}`, function (e) {
            if (!pressTimer) return;
            if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) {
                clearTimeout(pressTimer);
                pressTimer = null;
            }
        });

        $(document).on('pointerup pointercancel', `.${CLS}`, function () {
            clearTimeout(pressTimer);
            pressTimer = null;
        });

        $(document).on('contextmenu', `.${CLS}`, function (e) {
            e.preventDefault();
            e.stopPropagation();
            clearTimeout(pressTimer);
            openQuickModal();
        });

        $(document).on('click', `.${CLS}`, async function (e) {
            if (longPressed) {
                longPressed = false;
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            const mesEl = this.closest('.mes');
            if (mesEl) await handleCopyClick(mesEl);
        });

        // 设置面板与快捷弹窗交互事件（事件委托，双向同步）
        $(document).on('click', '.st-ch-mode-btn', function () {
            setMode($(this).data('mode'));
        });

        $(document).on('click', '.st-ch-chip-toggle', function () {
            const id = $(this).closest('.st-ch-chip').attr('data-tag-id');
            toggleTag(id);
        });

        $(document).on('click', '.st-ch-chip-del', function (e) {
            e.stopPropagation();
            removeTag($(this).attr('data-del-id'));
        });

        $(document).on('click', '.st-ch-select-all', () => setAllTagsEnabled(true));
        $(document).on('click', '.st-ch-select-none', () => setAllTagsEnabled(false));

        $(document).on('click', '.st-ch-add-btn', function () {
            const $input = $(this).closest('.st-ch-add-row').find('.st-ch-input');
            const val = $input.val();
            if (addTagsFromInput(val)) {
                $('.st-ch-input').val('');
            }
        });

        $(document).on('keydown', '.st-ch-input', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                $(this).closest('.st-ch-add-row').find('.st-ch-add-btn').trigger('click');
            }
        });

        $(document).on('change', '.st-ch-keep-wrapper', function () {
            setKeepWrapper(this.checked);
        });

        $(document).on('click', '.st-ch-modal-close', closeQuickModal);
        $(document).on('click', '#st-copy-html-modal', function (e) {
            if (e.target === this) closeQuickModal();
        });

        // 悬浮逐段复制条事件
        $(document).on('click', '.st-cq-next', async () => {
            await copyQueueIndex(queueState.index + 1);
        });

        $(document).on('click', '.st-cq-prev', async () => {
            await copyQueueIndex(queueState.index - 1);
        });

        $(document).on('click', '.st-cq-meta', async () => {
            await copyQueueIndex(queueState.index);
        });

        $(document).on('click', '.st-cq-restart', async () => {
            await copyQueueIndex(0);
        });

        $(document).on('click', '.st-cq-close, .st-cq-done', closeQueueBar);
    });
})();
