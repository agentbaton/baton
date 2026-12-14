import { state } from '../state.js';
import { layoutPixels } from '../page-zoom.js';
import { loadingSpinner } from './loading.js';
import { runtimeInfo } from '../runtimes.js';
import { observeToolDetails, loadToolDetails, loadToolPreviews, toolDetailsSource } from '../tool-details.js';
import { t } from '../i18n/index.js';

// Tool rendering: Bash, Read, Edit, Write, Grep, Glob, etc.
(function () {
  // On cancel, the bridge denies the ask/plan with interrupt:true; CC overwrites the tool_result with this rejection text.
  var CANCEL_MARK = 'tool use was rejected';
  // Codex's past-tense header labels (dictionary keys).
  const CODEX_TOOL_NAMES = {
    Read: 'tool.explored',
    Grep: 'tool.explored',
    Glob: 'tool.explored',
    Edit: 'tool.edited',
    Write: 'tool.edited',
    TodoWrite: 'tool.updatedPlan',
    ViewImage: 'tool.viewedImage',
    ToolSearch: 'tool.searchedTools',
    WebSearch: 'tool.searchedWeb',
    get_goal: 'tool.checkedGoal',
    spawn_agent: 'tool.spawnedAgent',
    send_input: 'tool.sentAgentInput',
    wait_agent: 'tool.waitedAgent',
    close_agent: 'tool.closedAgent',
    request_user_input: 'tool.requestedInput',
    Agent: 'tool.ranAgent',
    WriteStdin: 'tool.ran',
  };
  function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const SHELL_HIGHLIGHT_CACHE_LIMIT = 256;
  const SHELL_HIGHLIGHT_MAX_CHARS = 1024;
  const READ_HIGHLIGHT_CACHE_LIMIT = 64;
  const READ_HIGHLIGHT_MAX_CHARS = 128 * 1024;
  const shellHighlightCache = new Map();
  const readHighlightCache = new Map();
  const shellKeywords = new Set([
    'case', 'do', 'done', 'elif', 'else', 'esac', 'fi', 'for', 'function',
    'if', 'in', 'select', 'then', 'time', 'until', 'while',
  ]);

  function shellToken(kind, text) {
    return `<span class="shell-token shell-${kind}">${esc(text)}</span>`;
  }

  function shellOperatorAt(source, index) {
    const three = source.slice(index, index + 3);
    if (three === '<<<' || three === '<<-' || three === ';;&') return three;
    const two = source.slice(index, index + 2);
    if (['&&', '||', '<<', '>>', '|&', ';;', ';&', '>&', '<&', '>|'].includes(two)) return two;
    return '|;&><()'.includes(source[index]) ? source[index] : '';
  }

  function readQuotedShellToken(source, start) {
    const quote = source[start];
    let index = start + 1;
    while (index < source.length) {
      if (source[index] === '\\' && quote === '"' && index + 1 < source.length) {
        index += 2;
        continue;
      }
      if (source[index] === quote) {
        index++;
        break;
      }
      index++;
    }
    return index;
  }

  function readShellVariable(source, start) {
    if (source[start + 1] === '{') {
      const end = source.indexOf('}', start + 2);
      return end === -1 ? source.length : end + 1;
    }
    if (source[start + 1] === '(') return Math.min(start + 2, source.length);
    let index = start + 1;
    while (index < source.length && /[A-Za-z0-9_?!#$*@-]/.test(source[index])) index++;
    return index === start + 1 ? start + 1 : index;
  }

  function heredocEnd(source, start, delimiter) {
    let lineStart = start;
    while (lineStart <= source.length) {
      const newline = source.indexOf('\n', lineStart);
      const lineEnd = newline === -1 ? source.length : newline;
      if (source.slice(lineStart, lineEnd).trim() === delimiter) {
        return { bodyEnd: lineStart, delimiterEnd: lineEnd };
      }
      if (newline === -1) break;
      lineStart = newline + 1;
    }
    return null;
  }

  // Lightweight shell highlighting for compact tool rows. It recognizes syntax
  // positions rather than executable names, so new CLIs work without a command catalog.
  function highlightShellCommand(command) {
    const source = String(command || '');
    if (!source) return '';
    if (shellHighlightCache.has(source)) {
      const cached = shellHighlightCache.get(source);
      shellHighlightCache.delete(source);
      shellHighlightCache.set(source, cached);
      return cached;
    }
    if (source.length > SHELL_HIGHLIGHT_MAX_CHARS) {
      return esc(source);
    }

    let html = '';
    let index = 0;
    let expectsCommand = true;
    let expectsHeredocDelimiter = false;
    let pendingHeredoc = '';
    while (index < source.length) {
      const char = source[index];
      if (char === '\n') {
        html += '\n';
        index++;
        expectsCommand = true;
        if (pendingHeredoc) {
          const end = heredocEnd(source, index, pendingHeredoc);
          if (end) {
            html += shellToken('string', source.slice(index, end.bodyEnd));
            html += shellToken('heredoc', source.slice(end.bodyEnd, end.delimiterEnd));
            index = end.delimiterEnd;
          }
          pendingHeredoc = '';
        }
        continue;
      }
      if (/\s/.test(char)) {
        let end = index + 1;
        while (end < source.length && source[end] !== '\n' && /\s/.test(source[end])) end++;
        html += esc(source.slice(index, end));
        index = end;
        continue;
      }
      if (char === '#' && (index === 0 || /\s/.test(source[index - 1]))) {
        const end = source.indexOf('\n', index);
        const commentEnd = end === -1 ? source.length : end;
        html += shellToken('comment', source.slice(index, commentEnd));
        index = commentEnd;
        continue;
      }
      if (char === '"' || char === "'") {
        const end = readQuotedShellToken(source, index);
        const token = source.slice(index, end);
        html += shellToken(expectsHeredocDelimiter ? 'heredoc' : 'string', token);
        if (expectsHeredocDelimiter) {
          pendingHeredoc = token.slice(1, token.endsWith(char) ? -1 : undefined);
          expectsHeredocDelimiter = false;
        }
        index = end;
        continue;
      }
      if (char === '$') {
        const end = readShellVariable(source, index);
        html += shellToken('variable', source.slice(index, end));
        index = end;
        continue;
      }
      const operator = shellOperatorAt(source, index);
      if (operator) {
        html += shellToken('operator', operator);
        index += operator.length;
        expectsHeredocDelimiter = operator === '<<' || operator === '<<-';
        if (['&&', '||', '|', '|&', ';', '&', '('].includes(operator)) expectsCommand = true;
        continue;
      }

      let end = index + 1;
      while (end < source.length
        && !/\s/.test(source[end])
        && source[end] !== '"'
        && source[end] !== "'"
        && source[end] !== '$'
        && !shellOperatorAt(source, end)) {
        end++;
      }
      const token = source.slice(index, end);
      let kind = '';
      if (expectsHeredocDelimiter) {
        kind = 'heredoc';
        pendingHeredoc = token;
        expectsHeredocDelimiter = false;
      } else if (/^--?[^-]/.test(token) || /^-\d/.test(token)) {
        kind = 'option';
      } else if (shellKeywords.has(token)) {
        kind = 'keyword';
        if (['do', 'else', 'elif', 'then'].includes(token)) expectsCommand = true;
      } else if (expectsCommand && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
        kind = 'variable';
      } else if (expectsCommand) {
        kind = 'command-name';
        expectsCommand = false;
      }
      html += kind ? shellToken(kind, token) : esc(token);
      index = end;
    }

    if (shellHighlightCache.size >= SHELL_HIGHLIGHT_CACHE_LIMIT) {
      shellHighlightCache.delete(shellHighlightCache.keys().next().value);
    }
    shellHighlightCache.set(source, html);
    return html;
  }
  window.highlightShellCommand = highlightShellCommand;

  // ANSI escape codes in terminal output → colored HTML (XSS-safe via anser).
  // Fast path: no ESC byte or lib not loaded → plain esc().
  function ansiHtml(str) {
    if (!str) return '';
    str = String(str);
    if (str.indexOf('\x1b') === -1) return esc(str);
    if (!window.Anser) return esc(str);
    // use_classes: emit `ansi-*` class names instead of inline RGB, so our theme
    // controls the palette (CC's default colours/dim are unreadable on our backgrounds).
    return window.Anser.ansiToHtml(window.Anser.escapeForHtml(str), { use_classes: true });
  }
  window.ansiHtml = ansiHtml;

  // Render Bash tool
  function codexCommandSummary(actions) {
    if (!Array.isArray(actions) || !actions.length) return '';
    const kinds = new Set(actions.map((action) => action?.type));
    if (kinds.size !== 1) return '';
    const kind = actions[0]?.type;
    if (kind === 'read') {
      const names = actions.map((action) => action?.name || action?.path).filter(Boolean);
      return names.length ? t('tool.summaryRead', { items: names.join(', ') }) : '';
    }
    if (kind === 'search') {
      const terms = actions.map((action) => action?.query || action?.path).filter(Boolean);
      return terms.length ? t('tool.summarySearch', { items: terms.join(', ') }) : '';
    }
    if (kind === 'list_files') {
      const paths = actions.map((action) => action?.path).filter(Boolean);
      return paths.length ? t('tool.summaryList', { items: paths.join(', ') }) : t('tool.summaryListFiles');
    }
    return '';
  }

  // `baton agent run|wait` (bridge/agent-cli.mjs): the agent it handed work to, the task and that agent's reply.
  // At the start of the command (after an optional `cd … &&` and env assignments), not quoted inside another one.
  const AGENT_CALL = /^\s*(?:cd\s+\S+\s*&&\s*)?(?:\w+=\S*\s+)*(?:"[^"]*[/\\]baton(?:\.cmd)?"|'[^']*[/\\]baton(?:\.cmd)?'|(?:[^\s"']*[/\\])?baton(?:\.cmd)?)\s+agent\s+(run|wait|stop)\b([\s\S]*)$/;
  function renderAgentCall(cmd, result, toolId) {
    const [, verb, rest] = cmd.match(AGENT_CALL);
    const option = (name) => rest.match(new RegExp(`--${name}[=\\s]+["']?([^\\s"']+)`))?.[1] || '';
    let out = null;
    const lines = result != null ? resultText(result).trim().split('\n') : [];
    const last = lines[lines.length - 1] || '';
    try { out = JSON.parse(last); } catch {
      // History keeps the first 500 characters of a result: its leading fields still name the Session.
      const head = last.match(/^\{"session":"([^"]+)","runtime":"([^"]+)","status":"([^"]+)"(?:,"reply":"(.*))?/s);
      if (head) {
        let reply = '';
        try { reply = JSON.parse(`"${(head[4] || '').replace(/\\?$/, '')}"`); } catch { reply = head[4] || ''; }
        out = { session: head[1], runtime: head[2], status: head[3], reply: reply && `${reply}…` };
      }
    }
    // Only `baton agent`'s own line counts (e.g. `…; echo $?` ends with a number).
    if (!out || (typeof out.status !== 'string' && !out.error)) out = null;
    const runtime = out?.runtime || option('runtime') || (option('session').includes(':') ? option('session').slice(0, option('session').indexOf(':')) : 'claude');
    const task = rest.replace(/--(runtime|session|worktree|timeout|model|effort)[=\s]+["']?[^\s"']+["']?/g, '').replace(/--no-wait\b/g, '').replace(/[;&|]+[\s\S]*$/, '').trim().replace(/^["']|["']$/g, '');
    // A new run names its Session only when the command ends: until then it is the child the thread list shows (app.js).
    const pending = verb === 'run' && result == null && !option('session');
    // Still running: no result yet, or one that returned at its timeout (history pages leave the output out: not running).
    const running = result == null || (!!out && out.status !== 'completed' && !out.error);
    const session = out?.session || option('session') || (pending && window.agentCallSession?.(toolId, runtime, task)) || '';
    if (running && session) window.watchAgentCall?.(toolId, session); // its progress shows while the command runs
    const label = runtimeInfo(runtime).short;
    const status = out?.error || '';
    const heading = verb === 'stop' ? t('tool.agentStopped', { runtime: label }) : verb === 'wait' ? t('tool.agentWaiting', { runtime: label })
      : option('session') ? t('tool.agentContinued', { runtime: label }) : t('tool.agentHanded', { runtime: label });
    // In the header, on the right: visible while the card is collapsed.
    // A history page leaves the output out: then the Session is read from the details when tapped.
    const target = session ? ` data-session="${esc(session)}"` : pending ? ` data-pending-runtime="${esc(runtime)}"` : '';
    const open = target || (verb === 'run' && result?.content == null && result != null)
      ? `<button type="button" class="agent-call-open"${target} title="${esc(t('message.agentOpenTitle', { runtime: label }))}" onkeydown="event.stopPropagation()" onclick="event.stopPropagation();openAgentCall(this)">${t('message.agentOpen')}</button>` : '';
    // Under the header while the child runs: what it is doing now (app.js agentActivityHtml).
    const live = target && verb !== 'stop' && running
      ? `<div class="agent-call-activity"${target}>${session ? window.agentActivityHtml?.(session) || '' : ''}</div>` : '';
    return {
      agentCall: true,
      name: label,
      nameHtml: `<span class="agent-call-name">${window.runtimeIcon ? window.runtimeIcon(session, runtime) : ''}${esc(heading)}</span>`,
      activity: verb === 'run' ? t('tool.agentHanding', { runtime: label }) : t('tool.activityOngoing', { activity: heading }),
      desc: task || session,
      status,
      actionHtml: open,
      afterHeaderHtml: live,
      body: out?.reply ? `<div class="tool-value agent-call-reply assistant-text agent-call-md">${window.renderAssistantText ? window.renderAssistantText(out.reply) : esc(out.reply)}</div>` : result != null && !out ? `<div class="tool-value">${ansiHtml(resultText(result))}</div>` : '',
      collapsible: (out?.reply || '').length > 500,
    };
  }

  // The command a `bash -lc '…'` / `/bin/bash -lc "…"` wrapper runs (Codex's app-server reports commands so).
  function shellInner(cmd) {
    const arg = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+([\s\S]+)$/.exec(cmd.trim())?.[1];
    if (!arg) return cmd;
    if (/^'(?:[^']|'\\'')*'$/.test(arg)) return arg.slice(1, -1).replace(/'\\''/g, "'");
    if (/^"(?:[^"\\]|\\.)*"$/.test(arg)) return arg.slice(1, -1).replace(/\\(["\\$`])/g, '$1');
    return /['"]/.test(arg) ? cmd : arg;
  }

  function renderBash(input, result, toolId) {
    const cmd = input.command || input.cmd || JSON.stringify(input);
    const inner = shellInner(cmd);
    if (AGENT_CALL.test(inner)) return renderAgentCall(inner, result, toolId);
    const actions = result?.codexCommandActions || input.codexCommandActions;
    const summary = codexCommandSummary(actions) || input.description || '';
    const elevated = input.sandbox_permissions === 'require_escalated';
    const justification = elevated ? String(input.justification || '').trim() : '';
    return {
      name: 'Bash',
      desc: summary || cmd,
      elevated,
      body: (justification
        ? `<div class="tool-note"><span>${t('tool.requestReason')}</span>${esc(justification)}</div>`
        : '') + grid([
          [t('tool.in'), `<code class="shell-command">${highlightShellCommand(cmd)}</code>`],
          result != null ? [t('tool.out'), ansiHtml(resultText(result))] : null,
        ]),
    };
  }

  // Render Read tool
  function renderRead(input, result) {
    const file = shortPath(input.file_path || '');
    let desc = file;
    let line = '';
    if (input.offset || input.limit) {
      const from = (input.offset || 1);
      const to = input.limit ? from + input.limit - 1 : '';
      desc += ' ' + (to ? t('tool.readLines', { from, to }) : t('tool.readFrom', { from }));
      line = to ? `${from}-${to}` : String(from);
    }
    return {
      name: 'Read',
      desc,
      fileLink: input.file_path || '',
      fileLine: line,
      body: readResultBody(result, input.file_path || ''),
    };
  }

  function readResultBody(result, filePath) {
    if (!result) return '';
    const c = result.content;
    if (!c) return '';
    let text = '';
    if (typeof c === 'string') text = c;
    else if (Array.isArray(c)) text = c.filter(b => b.type === 'text' && b.text).map(b => b.text).join('');
    text = text.replace(/\r\n?/g, '\n').trimEnd();
    if (!text.trim()) return '';
    const source = parseReadSource(text);
    const highlighted = highlightReadCode(source.text, filePath);
    const code = source.lineNumbers
      ? '<div class="read-code-grid">'
        + '<pre class="read-line-numbers" aria-hidden="true">'
        + source.lineNumbers.join('\n')
        + '</pre>'
        + highlighted
        + '</div>'
      : highlighted;
    return `<div class="tool-value clamp read-value">${code}</div>`;
  }

  function parseReadSource(text) {
    const lines = text.split('\n');
    const numbered = [];
    let index = 0;
    for (; index < lines.length; index++) {
      const match = /^\s*(\d+)→(.*)$/.exec(lines[index]);
      if (!match) break;
      numbered.push({
        number: Number(match[1]),
        text: match[2],
      });
    }
    if (!numbered.length
      || numbered.some((line, index) =>
        index > 0 && line.number !== numbered[index - 1].number + 1)) {
      return { text, lineNumbers: null };
    }
    const trailing = lines.slice(index).filter(line => line.trim());
    if (trailing.length
      && !(trailing[0].trim() === '<system-reminder>'
        && trailing.at(-1).trim() === '</system-reminder>')) {
      return { text, lineNumbers: null };
    }
    return {
      text: numbered.map(line => line.text).join('\n'),
      lineNumbers: numbered.map(line => line.number),
    };
  }

  // File extension → hljs language
  function detectLang(path) {
    const file = String(path || '').split(/[\\/]/).pop() || '';
    const base = file.toLowerCase();
    const special = {
      dockerfile: 'dockerfile',
      makefile: 'makefile',
      jenkinsfile: 'groovy',
    };
    if (special[base]) return special[base];
    const ext = (file.split('.').pop() || '').toLowerCase();
    const map = { js:'javascript', mjs:'javascript', jsx:'javascript', ts:'typescript', tsx:'typescript',
      py:'python', rb:'ruby', css:'css', scss:'scss', html:'html', htm:'html', xml:'xml', svg:'xml',
      json:'json', jsonl:'json', sh:'bash', bash:'bash', zsh:'bash', yml:'yaml', yaml:'yaml',
      go:'go', rs:'rust', java:'java', swift:'swift', kt:'kotlin', kts:'kotlin', c:'c',
      h:'c', cpp:'cpp', cc:'cpp', cxx:'cpp', hpp:'cpp', cs:'csharp', php:'php', sql:'sql',
      lua:'lua', dart:'dart', scala:'scala', vue:'html', svelte:'html', md:'markdown',
      toml:'ini', ini:'ini', conf:'ini', proto:'protobuf', graphql:'graphql', gql:'graphql' };
    return map[ext] || null;
  }

  function highlightReadCode(text, filePath) {
    const lang = detectLang(filePath);
    const className = lang ? `read-code hljs language-${lang}` : 'read-code';
    if (!lang || text.length > READ_HIGHLIGHT_MAX_CHARS) {
      return `<code class="${className}">${esc(text)}</code>`;
    }
    if (!window.hljs?.getLanguage?.(lang)) {
      // Highlighted in place once the language loads.
      window.loadHljsLanguage?.(lang);
      return `<code class="${className}" data-hljs-language="${lang}">${esc(text)}</code>`;
    }

    const cacheKey = `${lang}\0${text}`;
    let html = readHighlightCache.get(cacheKey);
    if (html !== undefined) {
      readHighlightCache.delete(cacheKey);
      readHighlightCache.set(cacheKey, html);
    } else {
      try {
        html = window.hljs.highlight(
          text,
          { language: lang, ignoreIllegals: true },
        ).value;
      } catch (error) {
        html = esc(text);
      }
      if (readHighlightCache.size >= READ_HIGHLIGHT_CACHE_LIMIT) {
        readHighlightCache.delete(readHighlightCache.keys().next().value);
      }
      readHighlightCache.set(cacheKey, html);
    }
    return `<code class="${className}">${html}</code>`;
  }

  const diffSpecs = new Map();
  let diffInstances = new WeakMap();

  function diffSpecKey(file, oldStr, newStr) {
    const source = `${file}\0${oldStr}\0${newStr}`;
    let first = 2166136261;
    let second = 5381;
    for (let index = 0; index < source.length; index++) {
      const code = source.charCodeAt(index);
      first = Math.imul(first ^ code, 16777619);
      second = Math.imul(second, 33) ^ code;
    }
    return `diff-${(first >>> 0).toString(36)}-${(second >>> 0).toString(36)}-${source.length.toString(36)}`;
  }

  function normalizedDiffText(value) {
    return value.endsWith('\n') ? value : value + '\n';
  }

  function adoptCurrentDiffInstance(element, host, instance, key) {
    let current = element?.isConnected && element.dataset.diffKey === key
      ? element
      : host?.querySelector(`.diff-container[data-diff-key="${key}"]`);
    if (!current?.isConnected) return null;
    const owner = diffInstances.get(current);
    if (owner && owner !== instance) return null;
    diffInstances.set(current, instance);
    return current;
  }

  async function initializeDiffElement(element) {
    if (!element) return;
    const key = element.dataset.diffKey || '';
    if (!key) return;
    const existing = diffInstances.get(element);
    if (existing?.promise) return existing.promise;
    if (element.dataset.diffState === 'ready'
      || element.dataset.diffState === 'error') {
      return;
    }

    const spec = diffSpecs.get(key);
    if (!spec) {
      element.innerHTML = '<div class="diff-unavailable">' + esc(t('tool.diffUnavailable')) + '</div>';
      element.dataset.diffState = 'error';
      return;
    }

    const instance = { promise: null };
    const host = element.closest('.tool-node');
    diffInstances.set(element, instance);
    instance.promise = (async () => {
      const content = document.getElementById('content');
      let staging = null;
      element.dataset.diffState = 'loading';
      try {
        await Promise.all([
          window.loadDiffViewer?.(),
          window.loadHljsLanguage?.(detectLang(spec.fullPath)),
        ]);
        element = adoptCurrentDiffInstance(element, host, instance, key);
        if (!element) return;
        if (!window.Diff || !window.Diff2HtmlUI) throw new Error(t('tool.diffViewerUnavailable'));
        const a = normalizedDiffText(spec.oldStr);
        const b = normalizedDiffText(spec.newStr);
        const patch = window.Diff.createTwoFilesPatch(
          spec.file, spec.file, a, b, '', '', { context: 3 },
        );
        staging = document.createElement('div');
        staging.className = 'diff-container diff-render-staging';
        const targetWidth = Math.ceil(
          layoutPixels(element.getBoundingClientRect().width
            || element.closest('.tool-body')?.getBoundingClientRect().width || 0)
          || content?.clientWidth
          || 720,
        );
        staging.style.width = targetWidth + 'px';
        document.body.appendChild(staging);
        const ui = new window.Diff2HtmlUI(staging, patch, {
          drawFileList: false,
          fileListToggle: false,
          fileContentToggle: false,
          stickyFileHeaders: false,
          outputFormat: 'line-by-line',
          matching: 'lines',
          colorScheme: document.documentElement.dataset.theme || 'dark',
          highlight: true,
        });
        ui.draw();
        staging.querySelectorAll(
          '.d2h-file-wrapper, .d2h-file-diff, .d2h-code-wrapper, .d2h-diff-table, .d2h-diff-tbody',
        ).forEach((node) => {
          node.style.backgroundColor = 'transparent';
        });
        const lang = detectLang(spec.fullPath);
        if (lang) {
          staging.querySelectorAll('.d2h-code-line-ctn').forEach((node) => {
            node.classList.add('language-' + lang, lang);
          });
          staging.querySelectorAll('.d2h-file-wrapper').forEach((node) => {
            node.dataset.lang = lang;
          });
          staging.querySelectorAll('code').forEach((node) => {
            node.classList.add('language-' + lang, lang);
          });
        }
        ui.highlightCode();
        if (lang && window.hljs) {
          staging.querySelectorAll('.d2h-code-line-ctn').forEach((node) => {
            if (!node.textContent.trim() || node.querySelector('[class*="hljs-"]')) return;
            const delIns = node.querySelectorAll('del, ins');
            if (delIns.length) {
              delIns.forEach((tag) => {
                if (!tag.textContent.trim()) return;
                try {
                  tag.innerHTML = window.hljs.highlight(
                    tag.textContent, { language: lang, ignoreIllegals: true },
                  ).value;
                } catch (e) {}
              });
            } else {
              try {
                node.innerHTML = window.hljs.highlight(
                  node.textContent, { language: lang, ignoreIllegals: true },
                ).value;
              } catch (e) {}
            }
          });
        }
        element = adoptCurrentDiffInstance(element, host, instance, key);
        if (!element) return;
        if (!staging.querySelector('.d2h-file-wrapper')) {
          throw new Error(t('tool.diffNoContent'));
        }
        element.replaceChildren(...Array.from(staging.childNodes));
        staging.remove();
        element.dataset.diffState = 'ready';
      } catch (e) {
        element = adoptCurrentDiffInstance(element, host, instance, key);
        if (!element) return;
        console.warn('[diff] render failed:', e);
        const reason = String(e?.message || e || t('tool.unknownError'));
        element.innerHTML = '<div class="diff-unavailable">'
          + esc(t('tool.diffUnavailableReason', { reason })) + '</div>';
        element.dataset.diffState = 'error';
      } finally {
        staging?.remove();
        element = adoptCurrentDiffInstance(element, host, instance, key);
        if (!element) return;
        window.clampOverflow?.(element.closest('.tool-node'));
        if (state.stickBottom && content
          && content === document.getElementById('content')) {
          content.scrollTop = content.scrollHeight;
        }
      }
    })();
    return instance.promise;
  }

  window.initializeToolDetails = function (node) {
    if (!node) return Promise.resolve();
    window.loadImages?.(node);
    return Promise.all(Array.from(node.querySelectorAll('.diff-container[data-diff-key]'))
      .map((element) => initializeDiffElement(element)));
  };

  window.hydrateVisibleToolDetails = function (root) {
    if (!root) return Promise.resolve();
    const nodes = [];
    if (root.matches?.('.tool-node:not(.tool-details-collapsed)')) nodes.push(root);
    root.querySelectorAll?.('.tool-node:not(.tool-details-collapsed)').forEach((node) => {
      nodes.push(node);
    });
    return Promise.all(nodes.map((node) => window.initializeToolDetails(node)));
  };

  window.resetToolDetails = function () {
    diffSpecs.clear();
    diffInstances = new WeakMap();
    window.resetToolRunGroupState?.();
  };

  window.afterToolDomMutation = function (root) {
    return window.hydrateVisibleToolDetails(root);
  };

  function registerDiffSpec(file, fullPath, oldStr, newStr) {
    const key = diffSpecKey(fullPath || file, oldStr, newStr);
    if (!diffSpecs.has(key)) {
      diffSpecs.set(key, {
        key,
        file,
        fullPath,
        oldStr,
        newStr,
      });
    }
    return key;
  }

  // Render Edit tool with Diff2HtmlUI
  function renderEdit(input, result) {
    const file = shortPath(input.file_path || '');
    const fullPath = input.file_path || file;
    const oldStr = input.old_string || '';
    const newStr = input.new_string || '';

    if (result?.is_error) return {
      name: 'Edit', desc: file, fileLink: fullPath,
      body: grid([[t('tool.out'), esc(resultText(result))]]),
    };
    let diffHtml = '';
    if ((oldStr || newStr)
      && normalizedDiffText(oldStr) !== normalizedDiffText(newStr)) {
      const diffKey = registerDiffSpec(file, fullPath, oldStr, newStr);
      diffHtml = `<div class="diff-container" data-diff-key="${diffKey}"></div>`;
    }
    // A deleted file has no text on either side: the result says what happened.
    const outcome = !oldStr && !newStr && resultText(result).trim() ? grid([[t('tool.out'), esc(resultText(result))]]) : '';

    return { name: 'Edit', desc: file, fileLink: fullPath, body: diffHtml || outcome,
      status: /^Created\b/i.test(resultText(result).trim()) ? t('tool.created') : '' };
  }

  // Render Write tool
  function renderWrite(input, result) {
    const file = shortPath(input.file_path || '');
    return {
      name: 'Write',
      desc: file,
      fileLink: input.file_path || '',
      body: result != null ? `<div class="tool-value clamp">${esc(resultText(result))}</div>` : '',
    };
  }

  function renderViewImage(input) {
    const file = input.path || input.file_path || '';
    return {
      name: t('tool.viewImage'),
      desc: shortPath(file),
      fileLink: file,
      body: '',
    };
  }

  // Render Grep/Glob tool
  function renderSearch(name, input, result) {
    const pattern = input.pattern || '';
    const path = input.path ? shortPath(input.path) : '';
    const desc = path ? t('tool.searchIn', { pattern, path }) : pattern;
    return {
      name,
      desc,
      body: result != null && resultText(result).trim() ? `<div class="tool-value clamp">${ansiHtml(resultText(result))}</div>` : '',
    };
  }

  // Render TodoWrite as checklist
  function renderTodo(input, result) {
    const todos = input.todos || [];
    const explanation = String(input.explanation || '').trim();
    if (!todos.length && !explanation) return { name: t('tool.updateTodos'), desc: '', body: '' };
    const labels = { completed: t('tool.todoCompleted'), in_progress: t('tool.todoInProgress'), pending: t('tool.todoPending') };
    const icons = {
      completed: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M5.25 8.15 7.15 10l3.7-4.05"/></svg>',
      in_progress: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><circle class="plan-status-dot" cx="8" cy="8" r="2.25"/></svg>',
      pending: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/></svg>',
    };
    const html = todos.map(todo => {
      const s = Object.hasOwn(labels, todo.status) ? todo.status : 'pending';
      const text = String(todo.content || todo.step || '').trim();
      return `<div class="plan-item plan-item-${s}">
        <span class="plan-status-icon" role="img" aria-label="${labels[s]}">${icons[s]}</span>
        <span class="plan-item-text">${esc(text)}</span>
      </div>`;
    }).join('');
    const note = explanation
      ? `<div class="tool-note plan-explanation"><span>${t('tool.planNote')}</span>${esc(explanation)}</div>`
      : '';
    const list = html ? `<div class="plan-list">${html}</div>` : '';
    return { name: t('tool.updateTodos'), desc: '', body: note + list };
  }

  // CC ≥ 2.1.3xx frames the report for the model (optional notes, frame, indented report, footer).
  const HANDBACK_START = /^\s*(?:(?:<tools-used-before-summary>[\s\S]*?<\/tools-used-before-summary>|\[harness: [^\n]*\])\s*)*\[Subagent hand-back\]/;
  function agentReport(text) {
    const start = HANDBACK_START.exec(text);
    if (!start) return null;
    const at = text.indexOf('The report follows:', start[0].length);
    if (at < 0) return '';
    const lines = text.slice(at + 19).replace(/\nagentId: \S+ \(use SendMessage[\s\S]*$/, '').split('\n');
    const indent = lines.filter(l => l.trim()).reduce((n, l) => Math.min(n, /^ */.exec(l)[0].length), 99);
    return lines.map(l => l.replace(new RegExp(`^ {0,${indent}}`), '')).join('\n').trim();
  }

  // Render Agent tool with stats
  function renderAgent(input, result) {
    const desc = input.description || input.subagent_type || '';
    const meta = result?._agentMeta;
    let statsHtml = '';
    if (meta) {
      const secs = Math.round((meta.totalDurationMs || 0) / 1000);
      const calls = meta.totalToolUseCount;
      // Background agent launches with 0/0 stats (meaningless) — only show real counts; Kiro/Hermes give no count.
      if (calls > 0 || secs > 0) {
        statsHtml = `<span class="tool-status">${esc(Number.isFinite(calls) ? t('tool.agentStats', { count: calls, secs }) : t('tool.seconds', { secs }))}</span>`;
      }
    } else if (!result) {
      // No result yet — show running timer with tool_use id for later update
      const timerId = 'timer-' + Math.random().toString(36).slice(2, 8);
      statsHtml = `<span class="tool-status agent-timer" id="${timerId}">${esc(t('tool.seconds', { secs: 0 }))}</span>`;
      setTimeout(() => {
        const start = Date.now();
        const el = document.getElementById(timerId);
        if (!el) return;
        const iv = setInterval(() => {
          const timer = document.getElementById(timerId);
          if (!timer || timer.dataset.stopped) { clearInterval(iv); return; }
          timer.textContent = t('tool.seconds', { secs: Math.round((Date.now() - start) / 1000) });
        }, 1000);
      }, 50);
    }
    const bodyText = result ? resultText(result) : '';
    const report = agentReport(bodyText);
    let body = bodyText ? `<div class="tool-value">${esc(bodyText)}</div>` : '';
    let shown = bodyText;
    if (report) {
      const md = window.renderAssistantText ? window.renderAssistantText(report) : esc(report);
      body = `<div class="tool-value assistant-text agent-call-md">${md}</div>`;
      shown = report;
    } else if (report === '' && result?.truncated) {
      body = '<div class="tool-value">' + esc(t('tool.subagentReport')) + '</div>'; // the preview ended inside CC's frame; Show more loads it
      shown = '';
    }
    return {
      name: 'Agent',
      desc,
      _statsHtml: statsHtml,
      body,
      collapsible: shown.length > 500,
    };
  }

  const PLUG_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2v3M10 2v3M4.5 5h7v2.5a3.5 3.5 0 01-7 0zM8 11v3"/></svg>';
  const KEY_ARGS = ['title', 'name', 'path', 'query', 'url'];

  function compactValue(value, nested) {
    if (Array.isArray(value)) return value.map(item => compactValue(item, true)).join(', ');
    if (value && typeof value === 'object') {
      const text = Object.entries(value).map(([key, item]) => `${key}: ${compactValue(item, true)}`).join(', ');
      return nested ? `{${text}}` : text;
    }
    return String(value);
  }

  // Generic fallback: source badge + name + one key argument; the input as key/value rows.
  function renderGeneric(name, input, result) {
    const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
    const entries = Object.entries(input || {});
    const key = KEY_ARGS.find(k => typeof input?.[k] === 'string' && input[k]);
    const arg = key ? input[key] : entries.map(([, v]) => v).find(v => typeof v === 'string' && v.length <= 80);
    // Cancelled ask/plan: show a clean [Interrupted] instead of CC's long rejection text.
    var out = result != null ? resultText(result) : null;
    if (out != null && out.indexOf(CANCEL_MARK) !== -1) out = '[Interrupted]';
    const kv = entries.map(([k, v]) => `<span>${esc(k)}</span><span>${esc(compactValue(v))}</span>`).join('');
    return {
      name: mcp ? mcp[2] : name,
      badge: mcp?.[1],
      desc: truncate(arg, 80),
      body: grid([
        kv ? [t('tool.in'), `<div class="tool-kv">${kv}</div>`] : null,
        out != null && (out || !resultImages(result)) ? [t('tool.out'), ansiHtml(out)] : null,
      ]),
    };
  }

  function codexMcpInfo(input, result) {
    const server = result?.codexMcpServer || input?.codexMcpServer || '';
    const tool = result?.codexMcpTool || input?.codexMcpTool || '';
    return server && tool ? { server, tool } : null;
  }

  // Codex keeps its Called/Calling header (its run group folds different tools under it).
  function renderCodexMcp(input, result) {
    const invocation = codexMcpInfo(input, result);
    const visibleInput = Object.fromEntries(
      Object.entries(input || {}).filter(([key]) => !key.startsWith('codexMcp')),
    );
    return { ...renderGeneric(invocation.tool, visibleInput, result), desc: `${invocation.server}.${invocation.tool}` };
  }

  function renderWebSearch(input) {
    return {
      name: 'WebSearch',
      desc: input.query || input.url || '',
      body: '',
    };
  }

  function renderTerminalWait(input, result) {
    const command = result?.codexCommand || input.codexCommand || '';
    return {
      name: 'WriteStdin',
      desc: command || (input.session_id ? t('tool.terminalId', { id: input.session_id }) : t('common.terminal')),
      body: '',
      expandDesc: !!command,
    };
  }

  // Build tool grid HTML
  function grid(rows) {
    const valid = rows.filter(Boolean);
    if (!valid.length) return '';
    return `<div class="tool-grid">${valid.map(([label, content]) =>
      `<div class="tool-row"><div class="tool-label">${esc(label)}</div><div class="tool-value">${content}</div></div>`
    ).join('')}</div>`;
  }

  // Images a tool returned (Read of a png, an MCP screenshot), shown like message images; one gallery per card.
  // `local`: the file it came from, read again through the Bridge once the transfer copy expired.
  function resultImages(result, local) {
    const images = Array.isArray(result?.content) ? result.content.filter(b => b?.type === 'image' && b.key) : [];
    const localAttr = local ? ` data-local="${esc(local)}"` : '';
    return images.length ? `<div class="msg-attachments tool-images">${images.map(b => `<span class="img-placeholder markdown-image" data-key="${esc(b.key)}"${localAttr} data-alt="">`
      + `${window.loadingSpinner?.({ label: t('image.loading') }) || ''}</span>`).join('')}</div>` : '';
  }

  // Extract text from tool_result content
  function resultText(result) {
    if (!result) return '';
    const c = result.content;
    if (c == null) return ''; // a history page leaves truncated bodies out
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) return c.map(b => b.text || '').join('');
    return JSON.stringify(c);
  }

  function shortPath(p) {
    // Show last 2-3 segments
    const parts = p.split('/');
    return parts.length > 3 ? '.../' + parts.slice(-3).join('/') : p;
  }

  function truncate(s, max) {
    if (!s) return '';
    return s.length > max ? s.slice(0, max) + '...' : s;
  }

  function isExploreCommand(input, result) {
    return (result?.codexCommandKind || input?.codexCommandKind) === 'explore';
  }

  window.isCodexExploreTool = function (toolUse, result) {
    return toolUse?.name === 'Bash' && isExploreCommand(toolUse.input || {}, result);
  };

  window.isCodexMcpTool = function (toolUse, result) {
    return !!codexMcpInfo(toolUse?.input, result);
  };

  window.isCodexHiddenTool = function (toolUse, result) {
    if (toolUse?.name !== 'WriteStdin' || String(toolUse.input?.chars || '').length) return false;
    return !!result && result.codexWait !== 'waiting';
  };

  function codexToolName(name, input, result) {
    if (codexMcpInfo(input, result)) return result ? t('tool.called') : t('tool.calling');
    if (name === 'Bash') return isExploreCommand(input, result) ? t('tool.explored') : t('tool.ran');
    if (name === 'Edit' && input.file_path && !result?.is_error
      && resultText(result).split('\n').some(line => line.trim() === `D ${input.file_path}`)) {
      return t('tool.deleted');
    }
    if (name === 'WriteStdin' && !String(input.chars || '').length) {
      return result ? t('tool.waitedTerminal') : t('tool.waitingTerminal');
    }
    return CODEX_TOOL_NAMES[name] ? t(CODEX_TOOL_NAMES[name]) : name;
  }

  function exitCode(result) {
    if (Number.isInteger(result?.codexExitCode)) return result.codexExitCode;
    const match = /Process exited with code\s+(-?\d+)/i.exec(resultText(result));
    return match ? Number(match[1]) : null;
  }

  // Determine error state from result
  function toolState(result, name) {
    if (!result) return '';
    // AskUserQuestion/ExitPlanMode reply via deny carries is_error:true: an answer isn't an error; a cancel is 'warning'.
    if (name === 'AskUserQuestion' || name === 'ExitPlanMode' || name === 'exit_plan_mode') {
      return resultText(result).indexOf(CANCEL_MARK) !== -1 ? 'warning' : '';
    }
    if (result.is_error) return 'error';
    const code = exitCode(result);
    if (code !== null && code !== 0) return 'error';
    // Only check short results (tool stderr/error messages), not long agent outputs
    const text = resultText(result);
    // `baton agent` prints one JSON line: its own `error` decides, not words in the other agent's reply.
    try {
      const out = JSON.parse(text.trim().split('\n').pop());
      if (out && typeof out === 'object' && 'session' in out && 'runtime' in out) return out.error ? 'error' : '';
    } catch {}
    if (text.length < 500) {
      const low = text.toLowerCase();
      if (low.includes('error') || low.includes('failed') || low.includes('permission denied')) return 'error';
    }
    return '';
  }

  // Main: render a tool_use + tool_result pair (wrapping tl-item div is in render.js)
  window.detectLang = detectLang;
  const TOOL_DETAIL_POLICY = Object.freeze({
    enabled: true,
    historyCollapsed: true,
    realtimeCollapsed: true,
  });

  window.getToolDetailPolicy = function () {
    return TOOL_DETAIL_POLICY;
  };

  window.setToolDetailsCollapsed = function (node, collapsed) {
    if (!node) return;
    node.classList.toggle('tool-details-collapsed', collapsed);
    const header = node.querySelector(':scope > .tool-header');
    if (header?.classList.contains('tool-details-toggle')
      && header.getAttribute('aria-expanded') !== String(!collapsed)) {
      header.setAttribute('aria-expanded', String(!collapsed));
    }
  };

  window.toggleToolDetails = async function (header) {
    const selection = window.getSelection?.();
    if (selection?.toString()) return;
    const node = header?.closest('.tool-node');
    if (!node) return;
    // A body the history page left out is loaded first; the member opens once it arrives.
    const unloaded = (member) => member.querySelector(':scope > .tool-header')?.hasAttribute('data-edit-details')
      && !toolDetailsSource(member.dataset.toolId)?.full;
    const collapsed = !unloaded(node) && !node.classList.contains('tool-details-collapsed');
    const groupId = node.dataset.toolDetailsGroup;
    const root = node.closest('.messages') || document;
    const members = groupId
      ? Array.from(root.querySelectorAll('[data-tool-details-group]'))
        .filter((candidate) => candidate.dataset.toolDetailsGroup === groupId)
      : [node];
    // Bodies the history page left out come first as previews, all in one request: only the clicked
    // row shows the spinner, and the rows open once the previews are here. Edit loads its diff.
    const previews = collapsed ? [] : members.filter((member) => unloaded(member)
      && toolDetailsSource(member.dataset.toolId)?.toolUse?.name !== 'Edit');
    if (previews.length) {
      if (header.getAttribute('aria-busy') === 'true') return;
      const requestedSession = state.wsSessionId;
      const requestedDevice = state.appState.device;
      const indicator = document.createElement('span');
      indicator.className = 'tool-detail-loading';
      indicator.innerHTML = loadingSpinner({ size: 'small' });
      header.setAttribute('aria-busy', 'true');
      header.append(indicator);
      node.querySelector('.tool-detail-error')?.remove();
      try {
        await loadToolPreviews(previews.map((member) => member.dataset.toolId));
      } catch (error) {
        header.insertAdjacentHTML('afterend', '<div class="tool-detail-error">'
          + esc(error.message || t('tool.detailsFailed')) + '</div>');
        return;
      } finally {
        header.removeAttribute('aria-busy');
        indicator.remove();
      }
      if (requestedSession !== state.wsSessionId || requestedDevice !== state.appState.device || !node.isConnected) return;
      for (const member of previews) {
        const source = toolDetailsSource(member.dataset.toolId);
        if (source?.preview) member.innerHTML = window.renderToolNode(source.toolUse, source.toolResult, state.appState.runtime, { collapsed: true });
      }
      window.markToolRunGroups?.(root);
    }
    const loads = [];
    for (const member of members) {
      if (!collapsed && unloaded(member)) {
        loads.push(window.loadToolDetailsMore(member.querySelector(':scope > .tool-header'), true));
        continue;
      }
      window.setToolDetailsCollapsed(member, collapsed);
      if (!collapsed) {
        Promise.resolve(window.initializeToolDetails?.(member))
          .then(() => window.clampOverflow?.(member));
      }
    }
    if (groupId) {
      window.setToolRunGroupCollapsed?.(groupId, collapsed, root);
    }
    return Promise.all(loads);
  };

  window.openAgentCall = async function (button) {
    const runtime = button.dataset.pendingRuntime;
    const toolId = button.closest('.tool-node')?.dataset.toolId;
    const known = button.dataset.session || (runtime && window.agentCallSession?.(toolId, runtime));
    if (known) return window.openLinkedSession(known);
    if (runtime) return window.openAgentThreadsModal?.(); // the child is not listed yet
    if (!toolId || button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    let full = null;
    try { full = await loadToolDetails(toolId); } catch {}
    button.removeAttribute('aria-busy');
    const result = full?.toolResult;
    const session = (result ? resultText(result) : '').match(/"session":"([^"]+)"/)?.[1];
    if (session) window.openLinkedSession(session);
  };

  window.loadToolDetailsMore = async function (button, edit = false) {
    if (!button) return;
    if (button.getAttribute('aria-busy') === 'true') return;
    let node = button.closest('.tool-node');
    if (!node) return;
    const toolId = node.dataset.toolId;
    const requestedSession = state.wsSessionId;
    const requestedDevice = state.appState.device;
    button.setAttribute('aria-busy', 'true');
    const indicator = document.createElement('span');
    indicator.className = 'tool-detail-loading';
    indicator.innerHTML = loadingSpinner({ size: 'small' });
    if (edit) button.append(indicator);
    else button.innerHTML = indicator.innerHTML;
    node.querySelector('.tool-detail-error')?.remove();
    try {
      // An Edit draws its diff right after loading: fetching the viewer meanwhile takes the card from
      // collapsed to its diff without frames in between (Safari painted one of them wrong).
      const file = edit ? toolDetailsSource(toolId)?.toolUse?.input?.file_path : '';
      await Promise.all([loadToolDetails(toolId), edit && window.loadDiffViewer?.()?.catch(() => {}),
        file && window.loadHljsLanguage?.(detectLang(file))?.catch(() => {})]);
      if (requestedSession !== state.wsSessionId || requestedDevice !== state.appState.device) return;
      node = Array.from(document.querySelectorAll('.messages [data-tool-id]'))
        .find((member) => member.dataset.toolId === toolId);
      if (!node) return;
      const source = toolDetailsSource(toolId);
      if (!source?.full) return;
      const collapsed = edit || node.classList.contains('tool-details-collapsed');
      node.innerHTML = window.renderToolNode(
        source.toolUse, source.toolResult, state.appState.runtime, { collapsed },
      );
      window.setToolDetailsCollapsed(node, collapsed);
      window.markToolRunGroups?.(node.closest('.messages') || document);
      if (edit) {
        button.removeAttribute('aria-busy');
        button = node.querySelector(':scope > .tool-header');
        button.setAttribute('aria-busy', 'true');
        button.append(indicator);
      }
      await window.initializeToolDetails?.(node);
      if (edit) window.setToolDetailsCollapsed(node, false);
      window.clampOverflow?.(node);
      // Opening an Edit shows its diff at the collapsed height like any tool; Show more opens it fully.
      if (!edit) {
        const body = node.querySelector('.tool-body-content');
        const more = body?.querySelector('.clamp-btn');
        if (more) window.toggleExpand?.(more.parentElement);
        else body?.classList.add('open');
      }
    } catch (error) {
      if (node?.isConnected && requestedSession === state.wsSessionId
        && requestedDevice === state.appState.device) {
        const errorHtml = '<div class="tool-detail-error">'
          + esc(error.message || t('tool.detailsFailed')) + '</div>';
        if (edit) button.insertAdjacentHTML('afterend', errorHtml);
        else {
          const body = button.closest('.tool-body-content');
          body?.classList.add('open');
          button.insertAdjacentHTML('beforebegin', errorHtml);
        }
      }
    } finally {
      button.removeAttribute('aria-busy');
      if (edit) indicator.remove();
      else button.textContent = t('common.showMore');
    }
  };

  window.toggleToolDesc = function (header) {
    const expanded = header.classList.toggle('expanded-desc');
    header.setAttribute('aria-expanded', String(expanded));
  };

  window.renderToolNode = function (toolUse, toolResult, runtime, options = {}) {
    ({ toolUse, toolResult } = observeToolDetails(toolUse, toolResult));
    const name = toolUse.name || 'Tool';
    const truncated = toolResult?.truncated === true
      || (toolUse.truncated === true && !(name === 'Edit' && toolResult?.is_error));
    const input = toolUse.input || {};
    const source = toolDetailsSource(toolUse.id);
    const editRemote = name === 'Edit' && !toolResult?.is_error
      && (source?.toolUse.truncated === true || source?.toolResult?.truncated === true);
    const editPending = editRemote && !source?.full;
    // A history page carries no truncated tool body: expanding loads it first, as Edit does
    // (data-edit-details marks every such header).
    const remoteDetails = editRemote || (toolResult?.truncated === true && !Object.hasOwn(toolResult, 'content'));
    const detailPolicy = window.getToolDetailPolicy(runtime);
    const requestedDetailsCollapsed = detailPolicy.enabled && !!options.collapsed;
    const info = toolInfo(name, input, toolResult, runtime, editPending, toolUse.id);
    const imagesHtml = resultImages(toolResult, name === 'Read' ? input.file_path : '');
    // Store state as data attr for CSS (render.js adds .error/.warning to tl-item)
    window._lastToolState = toolState(toolResult, name);

    const status = info.status || '';
    const statusHtml = info._statsHtml || (status ? `<span class="tool-status">${esc(status)}</span>` : '');
    const elevatedHtml = info.elevated ? '<span class="tool-flag">' + esc(t('tool.elevated')) + '</span>' : '';
    const fileLine = info.fileLine || '';
    const matchId = (!fileLine && info.fileLink && (name === 'Edit' || name === 'Write')) ? (toolUse.id || '') : '';
    const descHtml = info.fileLink
      ? `<span class="tool-desc file-link" data-path="${esc(info.fileLink)}" data-name="${esc(info.desc)}" data-line="${esc(fileLine)}" data-match="${esc(matchId)}" onclick="event.stopPropagation();openFile(this.dataset.path,this.dataset.name,this.dataset.line,this.dataset.match)">${esc(info.desc)}</span>`
      : `<span class="tool-desc">${esc(info.desc)}</span>`;
    const id = 'tool-' + Math.random().toString(36).slice(2, 8);

    const noClamp = name === 'TodoWrite';
    const clampClass = noClamp ? ' no-clamp' : (info.collapsible ? ' collapsible' : '');
    const previewMore = truncated && (name !== 'Edit' || toolResult?.is_error)
      ? '<span class="clamp-btn tool-preview-more" role="button" tabindex="0"'
        + ' onclick="event.stopPropagation();loadToolDetailsMore(this)"'
        + ' onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();event.stopPropagation();loadToolDetailsMore(this)}">' + t('common.showMore') + '</span>'
      : '';
    const bodyHtml = !editPending && (info.body || truncated)
      ? `<div class="tool-body">
          <div class="tool-body-content${clampClass}" id="${id}"${truncated ? ' data-tool-preview="true"' : ''} ${noClamp ? '' : `onclick="toggleExpand(this)"`}>${info.body || ''}${previewMore}</div>
        </div>`
      : '';
    const detailsEnabled = detailPolicy.enabled && (!!info.body || truncated || editPending || !!imagesHtml);
    const detailsCollapsed = detailsEnabled && (requestedDetailsCollapsed || editPending);
    window._lastToolHasDetails = detailsEnabled;
    const baseHeaderClass = detailsEnabled
      ? 'tool-header tool-details-toggle'
      : (info.expandDesc ? 'tool-header expandable-desc' : 'tool-header');
    const headerAttrs = detailsEnabled
      ? ` role="button" tabindex="0" aria-expanded="${String(!detailsCollapsed)}"${truncated ? ' data-tool-preview="true"' : ''}
        ${remoteDetails ? 'data-edit-details="true"' : ''}
        onclick="toggleToolDetails(this)"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleToolDetails(this)}"`
      : info.expandDesc
      ? ` role="button" tabindex="0" aria-expanded="false"
        onclick="toggleToolDesc(this)"
        onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleToolDesc(this)}"`
      : '';
    const chevronHtml = detailsEnabled
      ? '<span class="tool-detail-chevron" aria-hidden="true">&#8250;</span>'
      : '';

    return `<div class="${baseHeaderClass}"${headerAttrs}>
        ${chevronHtml}
        ${info.badge ? `<span class="tool-source">${PLUG_SVG}${esc(info.badge)}</span>` : ''}
        <span class="tool-name">${info.nameHtml || esc(info.name)}</span>
        ${descHtml}
        ${elevatedHtml}
        ${statusHtml}
        ${info.actionHtml || ''}
      </div>
      ${info.afterHeaderHtml || ''}${bodyHtml}${imagesHtml}`;
  };

  function toolInfo(name, input, toolResult, runtime, editPending, toolId) {
    const codexMcp = runtime === 'codex' && codexMcpInfo(input, toolResult);
    const dispatchers = {
      Bash: () => renderBash(input, toolResult, toolId),
      Read: () => renderRead(input, toolResult),
      Edit: () => renderEdit(editPending ? { file_path: input.file_path } : input, toolResult),
      Write: () => renderWrite(input, toolResult),
      Grep: () => renderSearch('Grep', input, toolResult),
      Glob: () => renderSearch('Glob', input, toolResult),
      ViewImage: () => renderViewImage(input),
      TodoWrite: () => renderTodo(input, toolResult),
      Agent: () => renderAgent(input, toolResult),
      WebSearch: () => renderWebSearch(input),
      WriteStdin: () => !String(input.chars || '').length
        ? renderTerminalWait(input, toolResult)
        : {
          ...renderGeneric(name, input, toolResult),
          desc: String(input.chars),
        },
    };
    const info = codexMcp
      ? renderCodexMcp(input, toolResult)
      : (dispatchers[name] || (() => renderGeneric(name, input, toolResult)))();
    if (runtime === 'codex' && !info.agentCall) info.name = codexToolName(name, input, toolResult);
    return info;
  }

  // The tool card's header as one line ("Bash · npm test"; a block start without input: the name), for agent-call cards.
  window.toolActivity = function (toolUse, runtime) {
    const name = toolUse.name || 'Tool';
    if (!toolUse.input) return /^mcp__.+?__(.+)$/.exec(name)?.[1] || name;
    const cmd = name === 'Bash' && String(toolUse.input.command || toolUse.input.cmd || '').trim();
    const shell = cmd && shellInner(cmd);
    if (shell) return AGENT_CALL.test(shell) ? renderAgentCall(shell, null).activity : 'Bash · ' + shell;
    const info = toolInfo(name, toolUse.input, null, runtime, true);
    return [info.name, info.desc].filter(Boolean).join(' · ');
  };
})();
