package github

// listFields is the GraphQL selection for one PR row. The indentation matches
// the literal in buildListQuery.
const listFields = `        number
        title
        url
        createdAt
        updatedAt
        isDraft
        state
        headRefName
        headRepository { nameWithOwner }
        headRefOid
        baseRefName
        baseRefOid
        mergeable
        mergeStateStatus
        reviewDecision
        viewerLatestReview { state }
        additions
        deletions
        changedFiles
        author { login avatarUrl(size: 32) }
        repository { nameWithOwner squashMergeAllowed defaultBranchRef { name } }
        commits(last: 1) {
          totalCount
          nodes { commit { statusCheckRollup { state } } }
        }
        reviewRequests(first: 20) {
          nodes { requestedReviewer { ... on User { login } } }
        }
`

// prNodeIDQuery resolves the GraphQL node ID a draft mutation needs. REST has
// no endpoint for changing draft state.
const prNodeIDQuery = `query PRNodeID($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { id }
  }
}
`

const markReadyMutation = `mutation MarkReady($id: ID!) {
  markPullRequestReadyForReview(input: { pullRequestId: $id }) {
    pullRequest { isDraft }
  }
}
`

const convertToDraftMutation = `mutation ConvertToDraft($id: ID!) {
  convertPullRequestToDraft(input: { pullRequestId: $id }) {
    pullRequest { isDraft }
  }
}
`

// prBaseQuery reads the base branch and default branch a merge guard needs.
const prBaseQuery = `query PRBase($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name }
    pullRequest(number: $number) { baseRefName }
  }
}
`

// mergedHeadBranchQuery finds a closed pull request with the given head branch.
// Closed unmerged pull requests are ignored by the mergedAt check.
const mergedHeadBranchQuery = `query MergedHeadBranch($owner: String!, $name: String!, $branch: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(headRefName: $branch, states: [MERGED, CLOSED], first: 20) {
      nodes {
        number
        mergedAt
        headRepositoryOwner { login }
      }
    }
  }
}
`

// detailQuery fetches everything the detail header needs. Diffs come from REST.
const detailQuery = `query PRDetail($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      title
      url
      body
      state
      isDraft
      mergeable
      mergeStateStatus
      mergedAt
      mergedBy { login }
      mergeCommit { oid }
      headRefName
      headRepository { nameWithOwner }
      headRefOid
      baseRefName
      baseRefOid
      reviewDecision
      viewerLatestReview { state }
      createdAt
      updatedAt
      additions
      deletions
      changedFiles
      author { login }
      repository { nameWithOwner squashMergeAllowed defaultBranchRef { name } }
      baseRef {
        associatedPullRequests(first: 100, states: [OPEN]) {
          nodes { number title repository { nameWithOwner } }
        }
      }
      commits(last: 1) {
        totalCount
        nodes { commit { statusCheckRollup { state } } }
      }
      comments(first: 100) {
        nodes { author { login } body createdAt }
      }
      reviews(first: 50) {
        nodes {
          author { login }
          state
          body
          createdAt
        }
      }
      pendingReviews: reviews(first: 1, states: [PENDING]) {
        nodes { state }
      }
      reviewThreads(first: 50) {
        nodes { isResolved }
      }
    }
  }
}
`
