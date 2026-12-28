import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

const repositoryRoot = process.cwd();
const wikiDirectory = join(repositoryRoot, 'docs', 'wiki');
const kbDirectory = join(wikiDirectory, 'kb');
const allowedCategories = new Map([
  ['entities', '엔티티'],
  ['concepts', '개념'],
  ['decisions', '결정'],
]);

function displayPath(filePath) {
  return relative(repositoryRoot, filePath).split(sep).join('/');
}

function lineNumber(content, offset) {
  return content.slice(0, offset).split('\n').length;
}

function addError(errors, filePath, line, message) {
  errors.push(`${filePath}:${line}: ${message}`);
}

function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function levelTwoHeadings(content) {
  return [...content.matchAll(/^##\s+(.+?)\s*$/gmu)].map((match) => ({
    title: match[1],
    line: lineNumber(content, match.index),
    end: match.index + match[0].length,
  }));
}

function checkPageContent(filePath, content, category) {
  const errors = [];
  const fileName = basename(filePath);
  const decisionFileName = fileName.match(
    /^(\d{4}-\d{2}-\d{2})-(?:[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/,
  );
  const nameIsValid =
    category === 'decisions'
      ? decisionFileName && isCalendarDate(decisionFileName[1])
      : /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(fileName);

  if (!nameIsValid) {
    addError(
      errors,
      filePath,
      1,
      category === 'decisions'
        ? 'decision filename must use YYYY-MM-DD-{slug}.md'
        : 'filename must use kebab-case .md',
    );
  }

  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontmatter) {
    addError(errors, filePath, 1, 'missing YAML frontmatter');
  } else {
    const frontmatterStart = frontmatter.index + 4;
    const updated = frontmatter[1].match(/^updated: (\d{4}-\d{2}-\d{2})$/mu);
    if (!updated || !isCalendarDate(updated[1])) {
      addError(
        errors,
        filePath,
        lineNumber(content, frontmatterStart),
        'frontmatter must contain updated: YYYY-MM-DD calendar date',
      );
    }
    if (!/^tags: \[[^\]]+\]$/mu.test(frontmatter[1])) {
      addError(
        errors,
        filePath,
        lineNumber(content, frontmatterStart),
        'frontmatter must contain tags: [...]',
      );
    }
  }

  const headings = levelTwoHeadings(content);
  const sourceHeading = headings.at(-1);
  if (!sourceHeading || sourceHeading.title !== '출처') {
    addError(
      errors,
      filePath,
      sourceHeading?.line ?? 1,
      'the last level-2 heading must be ## 출처',
    );
    return errors;
  }

  const sourceLines = content.slice(sourceHeading.end).split(/\r?\n/);
  const nonEmptySourceLines = sourceLines
    .map((line, index) => ({ line, number: sourceHeading.line + index + 1 }))
    .filter(({ line }) => line.trim());
  if (nonEmptySourceLines.length === 0) {
    addError(
      errors,
      filePath,
      sourceHeading.line,
      'the source section must not be empty',
    );
    return errors;
  }

  const internalSource = /^- 내부: [^,]+, [^,]+, (\d{4}-\d{2}-\d{2}), .+\.$/u;
  const externalSource =
    /^- 외부: [^,]+, [^,]+, (?:(\d{4}-\d{2}-\d{2})|발행일 미상), (?:https?:\/\/\S+|URL 미상), 수집일 (\d{4}-\d{2}-\d{2})\.$/u;
  for (const { line, number } of nonEmptySourceLines) {
    const internal = line.match(internalSource);
    const external = line.match(externalSource);
    if (!internal && !external) {
      addError(
        errors,
        filePath,
        number,
        'source must use the required one-line internal or external format',
      );
      continue;
    }
    const dates = internal ? [internal[1]] : external.slice(1).filter(Boolean);
    if (dates.some((date) => !isCalendarDate(date))) {
      addError(errors, filePath, number, 'source dates must be calendar dates');
    }
  }

  return errors;
}

function checkKbLocations(pages) {
  const errors = [];
  for (const page of pages) {
    const segments = page.wikiPath.split('/');
    const category = segments[1];
    if (
      segments.length !== 3 ||
      segments[0] !== 'kb' ||
      !allowedCategories.has(category)
    ) {
      addError(
        errors,
        page.path,
        1,
        'KB pages must be directly under kb/entities, kb/concepts, or kb/decisions',
      );
    }
  }
  return errors;
}

function checkLinks(filePath, content, fileExists = existsSync) {
  const errors = [];
  const markdown = content.replace(/`[^`]*`/g, '');
  const linkPattern = /\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;

  for (const match of markdown.matchAll(linkPattern)) {
    const [, text, href] = match;
    const line = lineNumber(markdown, match.index);
    if (/^(?:https?:|mailto:)/iu.test(href)) continue;
    if (!/[가-힣]/u.test(text)) {
      addError(
        errors,
        filePath,
        line,
        'internal link text must include Korean',
      );
    }
    if (href.startsWith('/') || href.startsWith('#')) {
      addError(
        errors,
        filePath,
        line,
        'internal links must use a relative file path',
      );
      continue;
    }
    const target = href.split('#', 1)[0];
    const targetPath = resolve(dirname(filePath), target);
    if (!fileExists(targetPath)) {
      addError(
        errors,
        filePath,
        line,
        `internal link target does not exist: ${href}`,
      );
    }
  }

  return errors;
}

function checkIndexContent(
  filePath,
  content,
  kbPages,
  fileExists = existsSync,
) {
  const errors = [];
  const registrations = new Map();
  let category;
  const itemPattern = /^- \[([^\]]+)\]\(([^)]+)\) - (.+)$/u;

  for (const [index, line] of content.split(/\r?\n/).entries()) {
    const lineNumber = index + 1;
    const heading = line.match(/^##\s+(.+?)\s*$/u);
    if (heading) {
      category = [...allowedCategories.entries()].find(
        ([, title]) => title === heading[1],
      )?.[0];
      continue;
    }
    if (!line.startsWith('- ')) continue;

    const item = line.match(itemPattern);
    if (!item) {
      addError(
        errors,
        filePath,
        lineNumber,
        'index item must use - [title](path) - one-line summary',
      );
      continue;
    }
    const target = item[2];
    if (target.startsWith('/') || /^(?:https?:|mailto:)/iu.test(target)) {
      addError(
        errors,
        filePath,
        lineNumber,
        'index item must link to a relative KB page',
      );
      continue;
    }
    const targetPath = resolve(dirname(filePath), target);
    if (!fileExists(targetPath)) {
      addError(
        errors,
        filePath,
        lineNumber,
        `index target does not exist: ${target}`,
      );
      continue;
    }
    const targetWikiPath = relative(wikiDirectory, targetPath)
      .split(sep)
      .join('/');
    if (!targetWikiPath.startsWith('kb/')) {
      addError(
        errors,
        filePath,
        lineNumber,
        'index item must link to a KB page',
      );
      continue;
    }
    const targetCategory = targetWikiPath.split('/')[1];
    if (!category || category !== targetCategory) {
      addError(
        errors,
        filePath,
        lineNumber,
        'index item is under the wrong category heading',
      );
    }
    registrations.set(targetWikiPath, [
      ...(registrations.get(targetWikiPath) ?? []),
      lineNumber,
    ]);
  }

  for (const page of kbPages) {
    const lines = registrations.get(page.wikiPath) ?? [];
    if (lines.length === 0) {
      addError(
        errors,
        filePath,
        1,
        `KB page is not registered: ${page.wikiPath}`,
      );
    } else if (lines.length > 1) {
      for (const line of lines.slice(1)) {
        addError(
          errors,
          filePath,
          line,
          `KB page is registered more than once: ${page.wikiPath}`,
        );
      }
    }
  }

  return errors;
}

function checkLogContent(filePath, content) {
  const errors = [];
  let previousDate;
  for (const match of content.matchAll(/^##\s+(.+)$/gmu)) {
    const line = lineNumber(content, match.index);
    const entry = match[1].match(
      /^\[(\d{4}-\d{2}-\d{2})\] (ingest|query|lint) \| .+$/u,
    );
    if (!entry) {
      addError(
        errors,
        filePath,
        line,
        'log heading must use ## [YYYY-MM-DD] {ingest|query|lint} | title',
      );
      continue;
    }
    if (!isCalendarDate(entry[1])) {
      addError(errors, filePath, line, 'log date must be a calendar date');
      continue;
    }
    if (previousDate && entry[1] < previousDate) {
      addError(errors, filePath, line, 'log dates must be in ascending order');
    }
    previousDate = entry[1];
  }
  return errors;
}

async function findMarkdownFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findMarkdownFiles(filePath)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(filePath);
    }
  }
  return files;
}

function expectFailure(failures, label, errors) {
  if (errors.length === 0) failures.push(`${label} did not report an error`);
}

function runSelfTest() {
  const failures = [];
  const validPage = `---\nupdated: 2026-12-28\ntags: [wiki]\n---\n\n# 제목\n\n## 출처\n\n- 내부: 제목, 작성 주체, 2026-12-28, \`docs/wiki/kb/entities/example.md\`.\n`;

  expectFailure(
    failures,
    'kebab-case filename',
    checkPageContent(
      'docs/wiki/kb/entities/not_kebab.md',
      validPage,
      'entities',
    ),
  );
  expectFailure(
    failures,
    'decision filename',
    checkPageContent(
      'docs/wiki/kb/decisions/not-a-decision.md',
      validPage,
      'decisions',
    ),
  );
  expectFailure(
    failures,
    'frontmatter fields',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace('updated: 2026-12-28\n', ''),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'frontmatter calendar date',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace('updated: 2026-12-28', 'updated: 2026-13-45'),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'decision calendar date',
    checkPageContent(
      'docs/wiki/kb/decisions/2026-13-45-example.md',
      validPage,
      'decisions',
    ),
  );
  expectFailure(
    failures,
    'source heading',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace('## 출처', '## 참고'),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'empty source section',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace(/- 내부:[\s\S]+$/u, ''),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'source format',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace('작성 주체, ', ''),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'internal source calendar date',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace('2026-12-28, `docs', '2026-13-45, `docs'),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'external publication calendar date',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace(
        '- 내부: 제목, 작성 주체, 2026-12-28, `docs/wiki/kb/entities/example.md`.',
        '- 외부: 제목, 저자, 2026-13-45, https://example.com, 수집일 2026-12-28.',
      ),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'external collection calendar date',
    checkPageContent(
      'docs/wiki/kb/entities/example.md',
      validPage.replace(
        '- 내부: 제목, 작성 주체, 2026-12-28, `docs/wiki/kb/entities/example.md`.',
        '- 외부: 제목, 저자, 발행일 미상, https://example.com, 수집일 2026-13-45.',
      ),
      'entities',
    ),
  );
  expectFailure(
    failures,
    'KB location',
    checkKbLocations([
      { path: 'docs/wiki/kb/example.md', wikiPath: 'kb/example.md' },
    ]),
  );
  expectFailure(
    failures,
    'relative internal link',
    checkLinks('docs/wiki/example.md', '[영문](/absolute.md)', () => true),
  );
  expectFailure(
    failures,
    'internal link target',
    checkLinks('docs/wiki/example.md', '[한국어](missing.md)', () => false),
  );
  expectFailure(
    failures,
    'Korean internal link text',
    checkLinks('docs/wiki/example.md', '[English](exists.md)', () => true),
  );
  expectFailure(
    failures,
    'index rules',
    checkIndexContent(
      'docs/wiki/index.md',
      '## 엔티티\n\n- [한국어](kb/entities/example.md) - 요약\n- [한국어](kb/entities/example.md) - 중복\n- 잘못된 항목',
      [
        { wikiPath: 'kb/entities/example.md' },
        { wikiPath: 'kb/concepts/missing.md' },
      ],
      (filePath) => filePath.endsWith('kb/entities/example.md'),
    ),
  );
  expectFailure(
    failures,
    'log rules',
    checkLogContent(
      'docs/wiki/log.md',
      '## [2026-12-28] ingest | 기준 날짜\n\n## [2026-12-27] update | 잘못된 종류\n\n## [2026-12-26] ingest | 역순 날짜',
    ),
  );
  expectFailure(
    failures,
    'log calendar date',
    checkLogContent(
      'docs/wiki/log.md',
      '## [2026-13-45] ingest | 달력에 없는 날짜',
    ),
  );

  if (failures.length > 0)
    throw new Error(`Self-test failed: ${failures.join('; ')}`);
  console.log('Wiki verifier self-test passed.');
}

async function verifyWiki() {
  const errors = [];
  let pagePaths = [];
  try {
    pagePaths = await findMarkdownFiles(kbDirectory);
  } catch {
    addError(errors, 'docs/wiki/kb', 1, 'missing KB directory');
  }

  const pages = await Promise.all(
    pagePaths.map(async (pagePath) => ({
      path: displayPath(pagePath),
      absolutePath: pagePath,
      wikiPath: relative(wikiDirectory, pagePath).split(sep).join('/'),
      content: await readFile(pagePath, 'utf8'),
    })),
  );
  errors.push(...checkKbLocations(pages));

  const validPages = pages.filter((page) => {
    const segments = page.wikiPath.split('/');
    return (
      segments.length === 3 &&
      segments[0] === 'kb' &&
      allowedCategories.has(segments[1])
    );
  });
  for (const page of validPages) {
    errors.push(
      ...checkPageContent(page.path, page.content, page.wikiPath.split('/')[1]),
    );
  }

  const wikiFiles = await findMarkdownFiles(wikiDirectory);
  for (const filePath of wikiFiles) {
    const path = displayPath(filePath);
    const content = await readFile(filePath, 'utf8');
    errors.push(...checkLinks(path, content));
  }

  const indexPath = join(wikiDirectory, 'index.md');
  try {
    errors.push(
      ...checkIndexContent(
        displayPath(indexPath),
        await readFile(indexPath, 'utf8'),
        validPages,
      ),
    );
  } catch {
    addError(errors, 'docs/wiki/index.md', 1, 'missing index file');
  }

  const logPath = join(wikiDirectory, 'log.md');
  try {
    errors.push(
      ...checkLogContent(displayPath(logPath), await readFile(logPath, 'utf8')),
    );
  } catch {
    addError(errors, 'docs/wiki/log.md', 1, 'missing log file');
  }

  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    console.error('Rules: docs/wiki/README.md');
    process.exitCode = 1;
    return;
  }
  console.log(`Wiki verification passed for ${validPages.length} KB page(s).`);
}

if (process.argv.includes('--self-test')) {
  runSelfTest();
} else {
  await verifyWiki();
}
