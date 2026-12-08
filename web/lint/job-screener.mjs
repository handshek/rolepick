// This project's own lint rules, on top of Quartz's (web/quartz.eslint.config.mjs loads both).
// Each rule is a mistake agents made here more than once; the commit that fixed it is named beside the rule,
// and test/lint-rules.test.ts runs each rule on that mistake. Every message says what to do instead.
//
// An exception is an eslint-disable-next-line comment on the line, with a reason and "until YYYY-MM-DD"
// (test/lint-rules.test.ts fails once the date passes).

/** Quartz slots for a line of small text under or beside something. On this page they may only hold facts from data. */
const CAPTION_SLOTS = new Set([
  'AlertDescription', 'CardDescription', 'DialogDescription', 'EmptyDescription', 'FieldDescription', 'ItemDescription',
  'LabelHint', 'PageHeaderDescription', 'ProgressStepDescription', 'SheetDescription', 'StatDescription', 'TableCaption',
]);

/** Names for a field or prop that carries an explainer line (fdef717 deleted GROUPS[].hint). */
const EXPLAINER_NAME = /^(?:hint|hints|caption|subtitle|subheading|eyebrow|kicker|overline|tagline|blurb|helper|helperText|helpText)$/;

const DESIGN = 'web/DESIGN.md, Words, bans explainer text';

const elementName = opening => (opening.name.type === 'JSXIdentifier' ? opening.name.name : opening.name.type === 'JSXMemberExpression' ? opening.name.property.name : '');
const attr = (opening, name) => opening.attributes.find(a => a.type === 'JSXAttribute' && a.name.name === name);
/** Children that render something: not whitespace, not an empty {}. */
const content = el => el.children.filter(k => !(k.type === 'JSXText' && !k.value.trim()) && !(k.type === 'JSXExpressionContainer' && k.expression.type === 'JSXEmptyExpression'));
const hasLetters = s => /\p{L}/u.test(s);
const short = s => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 60 ? `${t.slice(0, 57)}...` : t; };

/** Whether an expression reads any value (a variable, a prop, a call), as opposed to being fixed text. */
function readsData(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'Identifier') return node.name !== 'undefined';
  if (node.type === 'JSXAttribute') return false; // className and friends are not what the slot says
  for (const key of Object.keys(node)) {
    if (key === 'parent' || key === 'loc' || key === 'range') continue;
    const v = node[key];
    if (Array.isArray(v) ? v.some(readsData) : v && typeof v.type === 'string' && readsData(v)) return true;
  }
  return false;
}

/** The fixed strings an expression can evaluate to: its literal branches, through ?:, && and ||. */
function fixedStrings(node, out = []) {
  if (!node) return out;
  if (node.type === 'Literal' && typeof node.value === 'string') out.push({node, text: node.value});
  else if (node.type === 'TemplateLiteral' && node.expressions.length === 0) out.push({node, text: node.quasis[0].value.cooked});
  else if (node.type === 'ConditionalExpression') { fixedStrings(node.consequent, out); fixedStrings(node.alternate, out); }
  else if (node.type === 'LogicalExpression') { fixedStrings(node.right, out); if (node.operator !== '&&') fixedStrings(node.left, out); }
  else if (node.type === 'JSXExpressionContainer') fixedStrings(node.expression, out);
  return out;
}

const noExplainer = {
  meta: {type: 'suggestion', docs: {description: 'No explainer, caption or helper text on the page (web/DESIGN.md, Words).'}, schema: []},
  create(context) {
    const reportName = (node, name) =>
      context.report({node, message: `"${name}" names an explainer line (${DESIGN}). Drop the field and the text it carries; the heading or the control says it.`});
    return {
      JSXElement(el) {
        const name = elementName(el.openingElement);
        const kids = content(el);
        // a1d994a: <TableEmpty title=...>The jobs that fit your roles show here...</TableEmpty>
        if (name === 'TableEmpty' && kids.length) {
          context.report({node: kids[0], message: `A TableEmpty is its title alone; the line under it explains the table (${DESIGN}). Delete the children and keep title.`});
          return;
        }
        if (!CAPTION_SLOTS.has(name) || !kids.length) return;
        // 4cfbc6c: <AlertDescription>No new checks start. The jobs already checked are kept...</AlertDescription>
        if (!kids.some(readsData)) {
          context.report({node: el.openingElement, message: `This <${name}> is a fixed sentence about the screen, not a fact from the run (${DESIGN}). Delete it; the title says the one thing.`});
          return;
        }
        // a1d994a and 0d12ddc: "Looking for ...{roles}. The results show here when the checks finish."
        if (name === 'PageHeaderDescription') {
          const fixed = kids.filter(k => hasLetters(k.type === 'JSXText' ? k.value : k.type === 'JSXExpressionContainer' && k.expression.type === 'Literal' && typeof k.expression.value === 'string' ? k.expression.value : ''));
          if (fixed.length)
            context.report({node: fixed[0], message: `PageHeaderDescription states facts from the run, each built from its data (see Results.tsx). Its fixed text "${short(fixed.map(k => k.value ?? k.expression.value).join(' ... '))}" explains the screen (${DESIGN}); delete it.`});
        }
      },
      JSXAttribute(node) {
        const n = typeof node.name.name === 'string' ? node.name.name : '';
        if (EXPLAINER_NAME.test(n)) return reportName(node.name, n);
        // a1d994a: <PageHeaderStat ... detail={picked === undefined ? "after the boards" : undefined} />
        if (n !== 'detail' || node.parent.type !== 'JSXOpeningElement' || elementName(node.parent) !== 'PageHeaderStat' || !node.value) return;
        for (const {node: at, text} of fixedStrings(node.value))
          if (hasLetters(text)) context.report({node: at, message: `A PageHeaderStat's detail is a number from the run (\`of \${total}\`), never words like "${short(text)}" (${DESIGN}). Pass detail={undefined} or drop it.`});
      },
      Property(node) {
        const k = node.key.type === 'Identifier' ? node.key.name : node.key.type === 'Literal' ? String(node.key.value) : '';
        if (!node.computed && EXPLAINER_NAME.test(k) && node.parent.type === 'ObjectExpression') reportName(node.key, k);
      },
      TSPropertySignature(node) {
        const k = node.key.type === 'Identifier' ? node.key.name : node.key.type === 'Literal' ? String(node.key.value) : '';
        if (EXPLAINER_NAME.test(k)) reportName(node.key, k);
      },
    };
  },
};

/** Quartz's xs sizes are 24px (made for a 40px header); this page's controls are 28, 32 or 44px. */
const SMALLER = {xs: 'sm', 'icon-xs': 'icon-sm'};

const controlHeight = {
  meta: {type: 'problem', docs: {description: 'Controls are 28, 32 or 44px (web/DESIGN.md, Size).'}, schema: []},
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.name !== 'size' || node.parent.type !== 'JSXOpeningElement' || !/^[A-Z]/.test(elementName(node.parent)) || !node.value) return;
        // 46f20a6: <Button size="xs">, <SegmentedControl size="xs">; e390d57: size="icon-xs"
        for (const {node: at, text} of fixedStrings(node.value))
          if (SMALLER[text])
            context.report({node: at, message: `size="${text}" makes a 24px control; controls here are 28, 32 or 44px (web/DESIGN.md, Size). Use size="${SMALLER[text]}" (28px).`});
      },
      Literal(node) {
        if (typeof node.value === 'string' && /\((?:--control-xs)\)/.test(node.value))
          context.report({node, message: '--control-xs is a 24px control; controls here are 28, 32 or 44px (web/DESIGN.md, Size). Use --control-sm (28px).'});
      },
    };
  },
};

const rules = {'no-explainer': noExplainer, 'control-height': controlHeight};

export default {
  meta: {name: 'job-screener'},
  rules,
  configs: {app: {rules: Object.fromEntries(Object.keys(rules).map(id => [`job-screener/${id}`, 'error']))}},
};
