// 复制小剧场：一键复制 AI 消息里 <snow></snow> 整段（含标签）
(() => {
    // 按钮位置：RIGHT 调大往左移，BOTTOM 调大往上移
    const RIGHT = '76px';
    const BOTTOM = '4px';
    const CLS = 'st-copy-snow';

    function extract(source) {
        const text = source.replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, '');
        let parts = [...text.matchAll(/<snow\b[^>]*>((?:(?!<snow\b)[\s\S])*?)<\/snow\s*>/gi)]
            .filter(m => m[1].trim())
            .map(m => m[0]);
        if (!parts.length) {
            // 标签没闭合（比如回复被截断）时，取到结尾
            const open = [...text.matchAll(/<snow\b[^>]*>/gi)].pop();
            const rest = open ? text.slice(open.index + open[0].length) : '';
            if (rest.trim() && !/<\/snow/i.test(rest)) parts = [text.slice(open.index).trim()];
        }
        return parts;
    }

    async function copy(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.readOnly = true;
            ta.style.cssText = 'position:fixed;top:0;opacity:0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            if (!ok) throw new Error('copy failed');
        }
    }

    jQuery(() => {
        $('head').append(`<style>
            #chat .mes { position: relative; }
            #chat .mes[is_user="false"] { padding-bottom: 28px; }
            .${CLS} { position: absolute; right: ${RIGHT}; bottom: ${BOTTOM}; z-index: 10;
                padding: 4px; font-size: 1.1em; opacity: .4; cursor: pointer; }
            .mes[is_user="true"] .${CLS} { display: none; }
        </style>`);

        const button = `<div class="${CLS} fa-solid fa-copy interactable" title="复制小剧场" tabindex="0"></div>`;
        $('#message_template .mes').append(button);
        $('#chat .mes').append(button);

        $(document).on('click', `.${CLS}`, async function () {
            const id = Number(this.closest('.mes').getAttribute('mesid'));
            const parts = extract(SillyTavern.getContext().chat[id]?.mes ?? '');
            if (!parts.length) return toastr.warning('这条消息里没有 <snow> 小剧场', '', { escapeHtml: true });
            try {
                await copy(parts.join('\n\n'));
                toastr.success('小剧场已复制');
            } catch {
                toastr.error('复制失败，请检查浏览器的剪贴板权限');
            }
        });
    });
})();
