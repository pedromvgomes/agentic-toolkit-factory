package mock

import (
	"cmp"
	"math"
	"slices"
	"strings"
)

// stationOf is the station each type of item stands at, as entryOf of the web UI's window/counts.ts
// has it. A type that is absent stands at none.
func stationOf(item Item) string {
	switch item.Type {
	case "decision_to_make":
		switch {
		case item.Issue == nil:
			return "new_work"
		case item.ExecutionID != "":
			return "detailing"
		}
		return "build"
	case "plan_to_approve", "mock_to_check":
		if item.Issue == nil {
			return "new_work"
		}
		return "detailing"
	case "feature_to_detail":
		return "detailing"
	case "item_to_queue":
		return "backlog"
	case "stopped_item":
		return "build"
	case "pr_to_settle":
		return "review"
	case "pr_to_merge":
		return "merge"
	}
	return ""
}

// sameWork reports whether crate is the work of item: by the pull request when the item has one, else
// by the issue among the crates with no pull request, else by the Execution.
func sameWork(item Item, crate Crate) bool {
	switch {
	case item.PullRequest != nil:
		return crate.PullRequest != nil && *crate.PullRequest == *item.PullRequest
	case item.Issue != nil:
		return crate.PullRequest == nil && crate.Issue != nil && *crate.Issue == *item.Issue
	default:
		return item.ExecutionID != "" && crate.ExecutionID == item.ExecutionID
	}
}

// addCrate puts the work of item at its station, unless a station already has it. The caller holds mu.
func (m *Mock) addCrate(item Item) {
	has := func(crate Crate) bool { return sameWork(item, crate) }
	if slices.ContainsFunc(m.stations, func(s Station) bool { return slices.ContainsFunc(s.Crates, has) }) {
		return
	}
	i := slices.IndexFunc(m.stations, func(s Station) bool { return s.Station == stationOf(item) })
	if i < 0 {
		return
	}
	m.stations[i].Crates = append(m.stations[i].Crates, Crate{
		State: item.State, Repository: item.Repository, Title: item.Title,
		Issue: item.Issue, PullRequest: item.PullRequest, ExecutionID: item.ExecutionID,
	})
	slices.SortStableFunc(m.stations[i].Crates, compareCrates)
}

// crateStates is the order of the states of the crates at a station.
var crateStates = []string{"waiting", "running", "ready", "idle", "stopped"}

// compareCrates is the order of the contract: state, repository, number, then the Execution among the
// crates with no number.
func compareCrates(a, b Crate) int {
	return cmp.Or(
		cmp.Compare(slices.Index(crateStates, a.State), slices.Index(crateStates, b.State)),
		strings.Compare(a.Repository, b.Repository),
		cmp.Compare(crateNumber(a), crateNumber(b)),
		strings.Compare(a.ExecutionID, b.ExecutionID),
	)
}

// crateNumber is the number a crate is ordered by, which puts a crate with none last.
func crateNumber(crate Crate) int {
	switch {
	case crate.PullRequest != nil:
		return crate.PullRequest.Number
	case crate.Issue != nil:
		return crate.Issue.Number
	}
	return math.MaxInt
}

// removeCrates takes the crates gone reports off the stations. The caller holds mu.
func (m *Mock) removeCrates(gone func(Crate) bool) {
	for i := range m.stations {
		m.stations[i].Crates = slices.DeleteFunc(m.stations[i].Crates, gone)
	}
}

// cloneStations returns stations whose crates can change without changing those of stations.
func cloneStations(stations []Station) []Station {
	cloned := slices.Clone(stations)
	for i := range cloned {
		cloned[i].Crates = slices.Clone(cloned[i].Crates)
	}
	return cloned
}
