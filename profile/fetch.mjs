// Reads public GitHub data into profile/data/github.json.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set: skipping the fetch. Cards will use sample data unless profile/data/github.json exists.');
  process.exit(0);
}

const { username } = JSON.parse(await readFile(new URL('config.json', import.meta.url), 'utf8'));

async function query(text, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: text, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) throw new Error(`GitHub API ${res.status}: ${JSON.stringify(body.errors ?? body)}`);
  if (!body.data.user) throw new Error(`GitHub user not found: ${username}`);
  return body.data;
}

// The searches say is:public because a personal token would also count private pull requests and issues.
const { user, pullRequests, issues } = await query(`query($login: String!, $prs: String!, $issues: String!) {
  pullRequests: search(type: ISSUE, query: $prs) { issueCount }
  issues: search(type: ISSUE, query: $issues) { issueCount }
  user(login: $login) {
  followers { totalCount }
  contributionsCollection {
    contributionYears
    contributionCalendar { totalContributions weeks { contributionDays { date contributionCount contributionLevel } } }
  }
} }`, { login: username, prs: `author:${username} type:pr is:public`, issues: `author:${username} type:issue is:public` });

// contributionsCollection covers one year at most, so ask for each year separately.
const { contributionYears: years, contributionCalendar: calendar } = user.contributionsCollection;
let commits = 0;
if (years.length) {
  const fields = years.map((y) => `y${y}: contributionsCollection(from: "${y}-01-01T00:00:00Z", to: "${y}-12-31T23:59:59Z") { totalCommitContributions }`);
  const { user: perYear } = await query(`query($login: String!) { user(login: $login) { ${fields.join('\n')} } }`, { login: username });
  commits = Object.values(perYear).reduce((sum, y) => sum + y.totalCommitContributions, 0);
}

const repos = [];
let after = null;
let repoCount;
do {
  const { user: { repositories } } = await query(`query($login: String!, $after: String) { user(login: $login) {
    repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes { isFork stargazerCount languages(first: 100) { edges { size node { name } } } }
    }
  } }`, { login: username, after });
  repos.push(...repositories.nodes);
  repoCount = repositories.totalCount;
  after = repositories.pageInfo.hasNextPage ? repositories.pageInfo.endCursor : null;
} while (after);

const languages = {};
for (const repo of repos.filter((r) => !r.isFork)) {
  for (const { size, node } of repo.languages.edges) languages[node.name] = (languages[node.name] ?? 0) + size;
}

const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const data = {
  username,
  commits,
  pullRequests: pullRequests.issueCount,
  issues: issues.issueCount,
  stars: repos.reduce((sum, r) => sum + r.stargazerCount, 0),
  repos: repoCount,
  followers: user.followers.totalCount,
  languages,
  calendar: {
    total: calendar.totalContributions,
    weeks: calendar.weeks.map((w) => w.contributionDays.map((d) => ({
      date: d.date, count: d.contributionCount, level: levels.indexOf(d.contributionLevel),
    }))),
  },
};

await mkdir(new URL('data/', import.meta.url), { recursive: true });
await writeFile(new URL('data/github.json', import.meta.url), JSON.stringify(data, null, 2));
const { calendar: cal, languages: langs, ...summary } = data;
console.log('Saved profile/data/github.json', { ...summary, contributions: cal.total, languages: Object.keys(langs).length });
