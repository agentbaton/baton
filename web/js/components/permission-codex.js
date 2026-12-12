import { t } from '../i18n/index.js';
export function isCodexPermissionRequest(msg) {
  return !!(msg.approvalType && msg.approvalType.indexOf('codex-') === 0)
    || !!(msg.input && msg.input.codexApproval);
}

export function createCodexPermissionController(options) {
  var renderPrompt = options.renderPrompt;
  var reply = options.reply;
  var dismiss = options.dismiss;
  var buildToolSummary = options.buildToolSummary;
  var request = null;
  var mcpFields = null;
  var mcpIndex = 0;
  var mcpAnswers = {}; // field id → value, kept for Back

  function reset() {
    request = null;
    mcpFields = null;
    mcpIndex = 0;
    mcpAnswers = {};
  }

  function show(msg) {
    reset();
    var input = msg.input || {};
    var approval = input.codexApproval || {};
    request = {
      requestId: msg.requestId,
      approvalType: msg.approvalType || null,
      input: input,
      decisions: Array.isArray(approval.availableDecisions)
        ? approval.availableDecisions
        : [],
    };

    if (request.approvalType === 'codex-goal-resume') {
      var goal = input.codexGoalResume || {};
      renderPrompt({
        title: t('permission.resumeGoalTitle'),
        description: t('permission.goal', { objective: goal.objective || '' }),
        options: [
          {
            label: t('permission.resumeGoal'),
            description: t('permission.resumeGoalDesc'),
            act: 'goal:resume',
            key: '1',
          },
          {
            label: t('permission.leavePaused'),
            description: t('permission.leavePausedDesc'),
            act: 'goal:leavePaused',
            key: '2',
          },
        ],
      });
    } else if (request.approvalType === 'codex-permissions') {
      renderPrompt(buildPermissionsPrompt(input));
    } else if (request.approvalType === 'codex-mcp-elicitation') {
      renderMcpPrompt(input.codexMcpElicitation || {});
    } else {
      var summary = buildToolSummary(msg.toolName, input);
      var promptOptions = buildDecisionOptions(approval, request.approvalType, input);
      renderPrompt({
        title: summary.title,
        description: summary.description,
        options: promptOptions.length ? promptOptions : [
          { label: t('common.cancel'), act: 'codex:cancel', key: '1', tone: 'deny' },
        ],
      });
    }
  }

  function choose(act, label, isTyped, picked) {
    if (!request) return false;

    if (request.approvalType === 'codex-goal-resume') {
      finish({
        approvalResponse: {
          action: act === 'goal:resume' ? 'resume' : 'leavePaused',
        },
      });
      return true;
    }

    if (request.approvalType === 'codex-permissions') {
      var permissionAction = act.indexOf('permissions:') === 0 ? act.slice(12) : 'deny';
      finish({
        approvalResponse: { action: permissionAction },
      });
      return true;
    }

    if (request.approvalType === 'codex-mcp-elicitation') {
      if (mcpFields) {
        chooseMcpField(act, label, isTyped, picked);
      } else {
        var mcpAction = act.indexOf('mcp:') === 0 ? act.slice(4) : 'cancel';
        finish({
          approvalResponse: { action: mcpAction },
        });
      }
      return true;
    }

    var index = act.indexOf('codex:') === 0
      ? parseInt(act.slice(6), 10)
      : NaN;
    var decision = request.decisions[index];
    if (decision === undefined) decision = cancelDecision();
    finish({ decision: decision });
    return true;
  }

  function cancel() {
    if (!request) return false;
    if (request.approvalType === 'codex-goal-resume') {
      finish({
        approvalResponse: { action: 'leavePaused' },
      });
    } else if (request.approvalType === 'codex-permissions') {
      finish({
        approvalResponse: { action: 'deny' },
      });
    } else if (request.approvalType === 'codex-mcp-elicitation') {
      finish({
        approvalResponse: { action: 'cancel' },
      });
    } else {
      finish({ decision: cancelDecision() });
    }
    return true;
  }

  function finish(payload) {
    reply(Object.assign({ requestId: request.requestId }, payload));
    dismiss();
  }

  function cancelDecision() {
    if (request.decisions.includes('cancel')) return 'cancel';
    if (request.decisions.includes('decline')) return 'decline';
    return 'cancel';
  }

  function renderMcpPrompt(elicitation) {
    if (elicitation.responseMode === 'form' && Array.isArray(elicitation.fields)
      && elicitation.fields.length) {
      mcpFields = elicitation.fields;
      renderMcpFormStep();
      return;
    }
    var title = elicitation.isToolApproval
      ? t('permission.runMcpTool')
      : t('permission.mcpRequestsInput', { server: elicitation.serverName || t('permission.mcpServer') });
    var promptOptions = [];
    if (elicitation.responseMode === 'approval') {
      promptOptions.push({
        label: t('permission.allow'),
        description: elicitation.isToolApproval
          ? t('permission.allowToolDesc')
          : t('permission.allowRequestDesc'),
        act: 'mcp:accept',
        key: '1',
      });
      if ((elicitation.persistModes || []).includes('session')) {
        promptOptions.push({
          label: t('permission.allowSession'),
          description: elicitation.isToolApproval
            ? t('permission.allowSessionToolDesc')
            : t('permission.allowSessionRequestDesc'),
          act: 'mcp:acceptForSession',
          key: String(promptOptions.length + 1),
        });
      }
      if ((elicitation.persistModes || []).includes('always')) {
        promptOptions.push({
          label: t('permission.alwaysAllow'),
          description: elicitation.isToolApproval
            ? t('permission.alwaysToolDesc')
            : t('permission.alwaysRequestDesc'),
          act: 'mcp:acceptAlways',
          key: String(promptOptions.length + 1),
        });
      }
      if (!elicitation.isToolApproval) {
        promptOptions.push({
          label: t('permission.deny'),
          description: t('permission.denyRequestDesc'),
          act: 'mcp:decline',
          key: String(promptOptions.length + 1),
          tone: 'deny',
        });
      }
    } else if (elicitation.responseMode === 'fallback') {
      promptOptions.push(
        {
          label: t('permission.provideInfo'),
          act: 'mcp:accept',
          key: '1',
        },
        {
          label: t('permission.continueWithout'),
          act: 'mcp:decline',
          key: '2',
          tone: 'deny',
        },
      );
    }
    promptOptions.push({
      label: t('common.cancel'),
      description: elicitation.isToolApproval ? t('permission.cancelToolDesc') : t('permission.cancelRequestDesc'),
      act: 'mcp:cancel',
      key: String(promptOptions.length + 1),
      tone: 'deny',
    });

    var description = elicitation.message || '';
    var displayParams = elicitation.displayParams || [];
    if (displayParams.length) {
      var paramLines = displayParams.map(function (param) {
        var value = param.value;
        if (typeof value !== 'string') {
          try { value = JSON.stringify(value); } catch (e) { value = String(value); }
        }
        if (value.length > 60) value = value.slice(0, 59) + '…';
        return (param.displayName || param.name) + ': ' + value;
      });
      description += (description ? '\n\n' : '') + paramLines.join('\n');
    }
    renderPrompt({
      title: title,
      description: description,
      options: promptOptions,
    });
  }

  // `between`: the wording inside "Must be …" (between 1 and 5) rather than the note's (from 1 to 5).
  function rangeText(input, between) {
    var min = input.minimum, max = input.maximum;
    return min != null && max != null ? t(between ? 'permission.rangeBetween' : 'permission.rangeFromTo', { min: min, max: max })
      : min != null ? t('permission.rangeAtLeast', { min: min }) : max != null ? t('permission.rangeAtMost', { max: max }) : '';
  }

  // `typed` / `error`: a refused entry, shown again with why.
  function renderMcpFormStep(typed, error) {
    var field = mcpFields[mcpIndex] || {};
    var elicitation = request.input.codexMcpElicitation || {};
    var prefix = mcpFields.length > 1 ? '[' + (mcpIndex + 1) + '/' + mcpFields.length + '] ' : '';
    var promptOptions = [];
    var multi = field.input && field.input.type === 'multiselect';
    var had = Object.hasOwn(mcpAnswers, field.id);
    var prev = mcpAnswers[field.id];
    if (multi) {
      promptOptions = field.input.options.map(function (option, index) {
        return { label: option.label, act: 'mcp-pick:' + index, check: (had ? prev : field.input.defaultValues).includes(option.value) };
      });
    } else if (field.input && field.input.type === 'select') {
      promptOptions = (field.input.options || []).map(function (option, index) {
        return {
          label: option.label,
          previous: had && prev === option.value,
          description: field.input.defaultIndex === index ? t('permission.default') : '',
          act: 'mcp-field:' + index,
        };
      });
    } else {
      var input = field.input || {};
      var hint = input.type !== 'number' ? input.format || '' : '';
      if (input.default != null) {
        promptOptions.push({ label: String(input.default), description: t('permission.default'), act: 'mcp-default' });
      }
      promptOptions.push({
        label: t('permission.enterValue'),
        act: 'mcp-text',
        hasInput: true,
        placeholder: (field.prompt || field.label || '') + (hint ? ' (' + hint + ')' : ''),
        value: typed ?? (had ? String(prev) : ''),
        error: error,
        note: input.type === 'number'
          ? (rangeText(input) ? t(input.integer ? 'permission.wholeNumberRange' : 'permission.numberRange', { range: rangeText(input) })
            : t(input.integer ? 'permission.wholeNumber' : 'permission.number')) : '',
      });
    }
    if (!field.required) {
      promptOptions.push({ label: t('permission.skip'), act: 'mcp-skip', tone: 'deny' });
    }
    if (mcpIndex > 0) promptOptions.push({ label: t('permission.back'), act: 'back', back: true });
    renderPrompt({
      title: prefix + (field.label || field.id || t('permission.mcpInput')),
      description: [
        mcpIndex === 0 ? elicitation.message : '',
        field.prompt && field.prompt !== field.label ? field.prompt : '',
      ].filter(Boolean).join('\n\n'),
      options: promptOptions,
      submit: multi ? { act: 'mcp-submit', min: field.input.minItems, max: field.input.maxItems } : null,
    });
  }

  function chooseMcpField(act, label, isTyped, picked) {
    var field = mcpFields[mcpIndex] || {};
    if (act === 'back') { mcpIndex--; renderMcpFormStep(); return; }
    if (act === 'mcp-skip') delete mcpAnswers[field.id];
    else {
      var value;
      if (act === 'mcp-submit') {
        value = picked.map(function (index) { return field.input.options[index].value; });
      } else if (act === 'mcp-default') {
        value = field.input.default;
      } else if (field.input && field.input.type === 'number') {
        value = /^-?(\d+(\.\d*)?|\.\d+)$/.test(label) ? Number(label) : NaN;
        var why = !isFinite(value) ? t('permission.enterNumber') : field.input.integer && value % 1 ? t('permission.mustBeWhole')
          : value < (field.input.minimum ?? -Infinity) || value > (field.input.maximum ?? Infinity) ? t('permission.mustBe', { range: rangeText(field.input, true) }) : '';
        if (why) return renderMcpFormStep(label, why);
      } else if (act === 'mcp-text' || isTyped) {
        value = label;
      } else {
        var index = parseInt(act.slice('mcp-field:'.length), 10);
        var option = (field.input && field.input.options || [])[index];
        if (!option) return;
        value = option.value;
      }
      mcpAnswers[field.id] = value;
    }
    if (mcpIndex < mcpFields.length - 1) {
      mcpIndex++;
      renderMcpFormStep();
      return;
    }
    finish({
      approvalResponse: {
        action: 'acceptForm',
        content: Object.assign({}, mcpAnswers),
      },
    });
  }

  return { show: show, choose: choose, cancel: cancel, reset: reset };
}

function decisionOption(decision, index, approval, approvalType, input) {
  var act = 'codex:' + index;
  var network = approval.networkApprovalContext;
  var additional = approval.additionalPermissions;
  if (decision === 'accept') {
    return { label: network ? t('permission.justOnce') : t('permission.yesProceed'), act: act, key: String(index + 1) };
  }
  if (decision === 'acceptForSession') {
    var sessionLabel = approvalType === 'codex-file-change'
      ? t('permission.sessionFiles')
      : (network
      ? t('permission.sessionHost')
      : (additional
        ? t('permission.sessionPermissions')
        : t('permission.sessionCommand')));
    return { label: sessionLabel, act: act, key: String(index + 1) };
  }
  if (decision === 'decline') {
    return {
      label: t('permission.declineRun'),
      act: act,
      key: String(index + 1),
      tone: 'deny',
    };
  }
  if (decision === 'cancel') {
    return {
      label: t('permission.tellCodex'),
      act: act,
      key: String(index + 1),
      tone: 'deny',
    };
  }
  if (decision && decision.acceptWithExecpolicyAmendment) {
    var amendment = decision.acceptWithExecpolicyAmendment.execpolicy_amendment || [];
    var amendmentText = amendment.join(' ').trim();
    var commandText = String(input && input.command || '').trim();
    return {
      label: commandMatchesExecpolicyAmendment(commandText, amendment)
        ? t('permission.neverAskCommand')
        : t('permission.neverAskPrefix', { prefix: amendmentText }),
      act: act,
      key: String(index + 1),
    };
  }
  if (decision && decision.applyNetworkPolicyAmendment) {
    var rule = decision.applyNetworkPolicyAmendment.network_policy_amendment || {};
    var allow = rule.action === 'allow';
    return {
      label: allow
        ? t('permission.allowHostFuture')
        : t('permission.blockHostFuture'),
      act: act,
      key: String(index + 1),
      tone: allow ? 'allow' : 'deny',
    };
  }
  return null;
}

function tokenizeDisplayedCommand(value) {
  var source = String(value || '').trim();
  if (!source) return [];

  var tokens = [];
  var token = '';
  var quote = '';
  var hasToken = false;
  for (var i = 0; i < source.length; i++) {
    var char = source[i];
    if (quote) {
      if (char === quote) {
        quote = '';
        hasToken = true;
      } else if (quote === '"' && char === '\\' && i + 1 < source.length) {
        var quotedNext = source[i + 1];
        if (quotedNext === '"' || quotedNext === '\\'
          || quotedNext === '$' || quotedNext === '`' || quotedNext === '\n') {
          token += quotedNext;
          hasToken = true;
          i++;
        } else {
          token += char;
          hasToken = true;
        }
      } else {
        token += char;
        hasToken = true;
      }
    } else if (char === '"' || char === "'") {
      quote = char;
      hasToken = true;
    } else if (char === '\\' && i + 1 < source.length) {
      var unquotedNext = source[i + 1];
      if (/\s/.test(unquotedNext) || unquotedNext === '"'
        || unquotedNext === "'" || unquotedNext === '\\') {
        token += unquotedNext;
        hasToken = true;
        i++;
      } else {
        token += char;
        hasToken = true;
      }
    } else if (/\s/.test(char)) {
      if (hasToken) {
        tokens.push(token);
        token = '';
        hasToken = false;
      }
    } else {
      token += char;
      hasToken = true;
    }
  }

  if (quote) return null;
  if (hasToken) tokens.push(token);
  return tokens;
}

function commandMatchesExecpolicyAmendment(commandText, amendment) {
  if (!commandText || !Array.isArray(amendment) || !amendment.length) return false;

  var amendmentText = amendment.join(' ').trim();
  if (commandText.trim() === amendmentText) return true;

  var commandTokens = tokenizeDisplayedCommand(commandText);
  if (!commandTokens || commandTokens.length !== amendment.length) return false;

  return amendment.every(function (part, index) {
    var ruleToken = String(part);
    var displayToken = commandTokens[index];
    return displayToken === ruleToken
      || displayToken === ruleToken.replace(/\\/g, '\\\\');
  });
}

function buildDecisionOptions(approval, approvalType, input) {
  return (approval.availableDecisions || []).map(function (decision, index) {
    return decisionOption(decision, index, approval, approvalType, input);
  }).filter(Boolean);
}

function permissionPath(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.path === 'string') return value.path;
  if (value && typeof value.special === 'string') return value.special;
  try { return JSON.stringify(value); } catch (e) { return String(value || ''); }
}

function describePermissions(input) {
  var requested = input.codexPermissions && input.codexPermissions.permissions || {};
  var lines = [];
  if (requested.network && requested.network.enabled) lines.push(t('permission.networkAccess'));
  var fs = requested.fileSystem || {};
  (fs.read || []).forEach(function (path) { lines.push(t('permission.readPath', { path: permissionPath(path) })); });
  (fs.write || []).forEach(function (path) { lines.push(t('permission.writePath', { path: permissionPath(path) })); });
  (fs.entries || []).forEach(function (entry) {
    var access = entry && entry.access;
    var accessKey = { read: 'permission.readPath', write: 'permission.writePath' }[access];
    lines.push(accessKey ? t(accessKey, { path: permissionPath(entry.path) })
      : access ? access.charAt(0).toUpperCase() + access.slice(1) + ': ' + permissionPath(entry.path)
        : t('permission.accessPath', { path: permissionPath(entry && entry.path) }));
  });
  if (input.reason) lines.unshift(input.reason);
  if (input.cwd) lines.push(t('permission.workingDirectory', { path: input.cwd }));
  return lines.join('\n') || t('permission.additionalRequested');
}

function buildPermissionsPrompt(input) {
  return {
    title: t('permission.grantTitle'),
    description: describePermissions(input),
    options: [
      {
        label: t('permission.grantTurn'),
        act: 'permissions:grantForTurn',
        key: '1',
      },
      {
        label: t('permission.grantTurnStrict'),
        act: 'permissions:grantForTurnWithStrictAutoReview',
        key: '2',
      },
      {
        label: t('permission.grantSession'),
        act: 'permissions:grantForSession',
        key: '3',
      },
      {
        label: t('permission.grantDeny'),
        act: 'permissions:deny',
        key: '4',
        tone: 'deny',
      },
    ],
  };
}
