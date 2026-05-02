// Tiny GraphQL client for Linear's API. No SDK — just fetch + a typed-ish
// wrapper that throws on errors so callers don't have to inspect response
// shape every time.

const ENDPOINT = 'https://api.linear.app/graphql';

export async function gql(token, query, variables = {}) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`linear http ${res.status}: ${await res.text()}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`linear graphql: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  return json.data;
}

export async function viewer(token) {
  const data = await gql(
    token,
    `query { viewer { id name email organization { id name urlKey } } }`,
  );
  return data.viewer;
}

export async function listTeams(token) {
  const data = await gql(
    token,
    `query { teams(first: 100) { nodes { id name key } } }`,
  );
  return data.teams.nodes;
}

export async function listProjects(token, teamId) {
  const data = await gql(
    token,
    `query($teamId: String!) {
       team(id: $teamId) {
         projects(first: 100) { nodes { id name slugId } }
       }
     }`,
    { teamId },
  );
  return data.team.projects.nodes;
}

export async function createProject(token, teamId, name) {
  const data = await gql(
    token,
    `mutation($input: ProjectCreateInput!) {
       projectCreate(input: $input) {
         success
         project { id name slugId }
       }
     }`,
    { input: { name, teamIds: [teamId] } },
  );
  if (!data.projectCreate.success) {
    throw new Error('projectCreate returned success=false');
  }
  return data.projectCreate.project;
}

export async function listIssues(token, projectId) {
  const data = await gql(
    token,
    `query($projectId: ID!) {
       issues(filter: { project: { id: { eq: $projectId } } }, first: 250) {
         nodes {
           id
           identifier
           title
           description
           updatedAt
           labels(first: 50) { nodes { id name } }
         }
       }
     }`,
    { projectId },
  );
  return data.issues.nodes;
}

export async function createIssue(token, { teamId, projectId, title, description, labelIds }) {
  const data = await gql(
    token,
    `mutation($input: IssueCreateInput!) {
       issueCreate(input: $input) {
         success
         issue { id identifier title description }
       }
     }`,
    { input: { teamId, projectId, title, description, labelIds } },
  );
  if (!data.issueCreate.success) throw new Error('issueCreate returned success=false');
  return data.issueCreate.issue;
}

export async function updateIssue(token, id, fields) {
  const data = await gql(
    token,
    `mutation($id: String!, $input: IssueUpdateInput!) {
       issueUpdate(id: $id, input: $input) {
         success
         issue { id identifier title description }
       }
     }`,
    { id, input: fields },
  );
  if (!data.issueUpdate.success) throw new Error('issueUpdate returned success=false');
  return data.issueUpdate.issue;
}

export async function archiveIssue(token, id) {
  const data = await gql(
    token,
    `mutation($id: String!) {
       issueArchive(id: $id) { success }
     }`,
    { id },
  );
  if (!data.issueArchive.success) throw new Error('issueArchive returned success=false');
}

export async function ensureLabel(token, teamId, name, color) {
  const data = await gql(
    token,
    `query($teamId: String!) {
       team(id: $teamId) { labels(first: 250) { nodes { id name } } }
     }`,
    { teamId },
  );
  const existing = data.team.labels.nodes.find((l) => l.name === name);
  if (existing) return existing;

  const created = await gql(
    token,
    `mutation($input: IssueLabelCreateInput!) {
       issueLabelCreate(input: $input) {
         success
         issueLabel { id name }
       }
     }`,
    { input: { name, color, teamId } },
  );
  if (!created.issueLabelCreate.success) {
    throw new Error('issueLabelCreate returned success=false');
  }
  return created.issueLabelCreate.issueLabel;
}
