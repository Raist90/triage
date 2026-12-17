package github

// listFields is the GraphQL selection for one PR row. The indentation matches
// the literal in buildListQuery.
const listFields = `        number
        title
        url
        updatedAt
        isDraft
        state
        headRefName
        headRefOid
        reviewDecision
        viewerLatestReview { state }
        additions
        deletions
        changedFiles
        author { login }
        repository { nameWithOwner }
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

// prCommitsQuery fetches one page of a pull request's commits, newest page
// first by paging backwards from the head. The page holds the newest 100
// commits not newer than the cursor.
const prCommitsQuery = `query PRCommits($owner: String!, $name: String!, $number: Int!, $before: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      headRefOid
      commits(last: 100, before: $before) {
        totalCount
        pageInfo { hasPreviousPage startCursor }
        nodes {
          commit {
            oid
            message
            committedDate
            author { name user { login } }
          }
        }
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
      headRefOid
      baseRefName
      reviewDecision
      viewerLatestReview { state }
      createdAt
      updatedAt
      additions
      deletions
      changedFiles
      author { login }
      repository { nameWithOwner squashMergeAllowed }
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
