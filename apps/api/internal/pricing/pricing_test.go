package pricing_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/dipshit-labs/beresin/apps/api/internal/pricing"
)

type expectedLineFixture struct {
	Visibility                   pricing.AddOnVisibility `json:"visibility"`
	ResolvedUnitAmount           int64                   `json:"resolvedUnitAmount"`
	Quantity                     int64                   `json:"quantity"`
	LineAmount                   int64                   `json:"lineAmount"`
	SelectionSource              pricing.SelectionSource `json:"selectionSource"`
	AdditionalTurnaroundEnabled  *bool                   `json:"additionalTurnaroundEnabled"`
	AdditionalWorkingDaysPerUnit int64                   `json:"additionalWorkingDaysPerUnit"`
	AdditionalWorkingDays        int64                   `json:"additionalWorkingDays"`
}

type calculationCaseFixture struct {
	ID            string                         `json:"id"`
	Description   string                         `json:"description"`
	Catalog       string                         `json:"catalog"`
	Path          string                         `json:"path"`
	CalculationID uuid.UUID                      `json:"calculationId"`
	Request       pricing.AuthorizedQuoteRequest `json:"request"`
	Expected      struct {
		ServiceRevision                int64                          `json:"serviceRevision"`
		AddOnsSubtotal                 int64                          `json:"addOnsSubtotal"`
		CustomItemsSubtotal            int64                          `json:"customItemsSubtotal"`
		TotalAmount                    int64                          `json:"totalAmount"`
		AdditionalWorkingDays          int64                          `json:"additionalWorkingDays"`
		EstimatedTurnaroundWorkingDays int64                          `json:"estimatedTurnaroundWorkingDays"`
		LinesByAddOnID                 map[string]expectedLineFixture `json:"linesByAddOnId"`
	} `json:"expected"`
}

type domainRejectionFixture struct {
	ID             string                         `json:"id"`
	Description    string                         `json:"description"`
	Catalog        string                         `json:"catalog"`
	Path           string                         `json:"path"`
	Request        pricing.AuthorizedQuoteRequest `json:"request"`
	ExpectedStatus int                            `json:"expectedStatus"`
	ExpectedCode   string                         `json:"expectedCode"`
}

type policyStageFixture struct {
	CalculationID     uuid.UUID                        `json:"calculationId"`
	Request           pricing.AuthorizedQuoteRequest   `json:"request"`
	PolicySuggestions []pricing.PolicyChargeSuggestion `json:"policySuggestions"`
	Expected          struct {
		ServiceRevision                int64 `json:"serviceRevision"`
		CatalogMutated                 bool  `json:"catalogMutated"`
		AddOnsSubtotal                 int64 `json:"addOnsSubtotal"`
		CustomItemsSubtotal            int64 `json:"customItemsSubtotal"`
		TotalAmount                    int64 `json:"totalAmount"`
		AdditionalWorkingDays          int64 `json:"additionalWorkingDays"`
		EstimatedTurnaroundWorkingDays int64 `json:"estimatedTurnaroundWorkingDays"`
	} `json:"expected"`
}

type conformanceFixtures struct {
	Policy pricing.PricingCalculationPolicy `json:"policy"`
	IDs    struct {
		CommissionID      uuid.UUID `json:"commissionId"`
		InternalGroupID   uuid.UUID `json:"internalGroupId"`
		QuoteOnlyOptionID uuid.UUID `json:"quoteOnlyOptionId"`
	} `json:"ids"`
	Catalog               map[string]pricing.ServiceBasis `json:"catalog"`
	PublicBasisProjection struct {
		SourceCatalog       string                     `json:"sourceCatalog"`
		ExpectedPublicBasis pricing.PublicServiceBasis `json:"expectedPublicBasis"`
		OmittedGroupIDs     []uuid.UUID                `json:"omittedGroupIds"`
		OmittedOptionIDs    []uuid.UUID                `json:"omittedOptionIds"`
	} `json:"publicBasisProjection"`
	OrderInvariance struct {
		Catalog string                     `json:"catalog"`
		Answers []pricing.BriefAnswerInput `json:"answers"`
		Orders  struct {
			AB []pricing.BriefAddOnSelection `json:"AB"`
			BA []pricing.BriefAddOnSelection `json:"BA"`
		} `json:"orders"`
		Expected struct {
			ServiceRevision                    int64         `json:"serviceRevision"`
			BasePrice                          pricing.Money `json:"basePrice"`
			AddOnsSubtotal                     pricing.Money `json:"addOnsSubtotal"`
			CustomItemsSubtotal                pricing.Money `json:"customItemsSubtotal"`
			TotalAmount                        pricing.Money `json:"totalAmount"`
			CompoundedWrongTotal               int64         `json:"compoundedWrongTotal"`
			BaseEstimatedTurnaroundWorkingDays int64         `json:"baseEstimatedTurnaroundWorkingDays"`
			AdditionalWorkingDays              int64         `json:"additionalWorkingDays"`
			EstimatedTurnaroundWorkingDays     int64         `json:"estimatedTurnaroundWorkingDays"`
			CanonicalAddOnIDs                  []uuid.UUID   `json:"canonicalAddOnIds"`
		} `json:"expected"`
	} `json:"orderInvariance"`
	CalculationCases                    []calculationCaseFixture `json:"calculationCases"`
	IntendedUseAndUndocumentedCondition struct {
		Catalog                string                                 `json:"catalog"`
		CalculationID          uuid.UUID                              `json:"calculationId"`
		IntendedUseVariants    []string                               `json:"intendedUseVariants"`
		Answers                []pricing.BriefAnswerInput             `json:"answers"`
		Selections             []pricing.BriefAddOnSelection          `json:"selections"`
		UndocumentedConditions []pricing.UndocumentedPricingCondition `json:"undocumentedConditions"`
		Expected               struct {
			ServiceRevision                int64 `json:"serviceRevision"`
			AddOnsSubtotal                 int64 `json:"addOnsSubtotal"`
			CustomItemsSubtotal            int64 `json:"customItemsSubtotal"`
			TotalAmount                    int64 `json:"totalAmount"`
			AdditionalWorkingDays          int64 `json:"additionalWorkingDays"`
			EstimatedTurnaroundWorkingDays int64 `json:"estimatedTurnaroundWorkingDays"`
		} `json:"expected"`
	} `json:"intendedUseAndUndocumentedCondition"`
	PolicySuggestionLifecycle struct {
		Catalog            string                         `json:"catalog"`
		BeforeConfirmation policyStageFixture             `json:"beforeConfirmation"`
		AfterConfirmation  policyStageFixture             `json:"afterConfirmation"`
		DismissedSample    pricing.PolicyChargeSuggestion `json:"dismissedSample"`
	} `json:"policySuggestionLifecycle"`
	RevisionImmutability struct {
		BoundRevision           int64                         `json:"boundRevision"`
		CurrentCatalogRevision  int64                         `json:"currentCatalogRevision"`
		Answers                 []pricing.BriefAnswerInput    `json:"answers"`
		Selections              []pricing.BriefAddOnSelection `json:"selections"`
		BoundQuoteCalculationID uuid.UUID                     `json:"boundQuoteCalculationId"`
		ExpectedBoundRev3       struct {
			ServiceRevision                int64 `json:"serviceRevision"`
			BasePrice                      int64 `json:"basePrice"`
			AddOnsSubtotal                 int64 `json:"addOnsSubtotal"`
			TotalAmount                    int64 `json:"totalAmount"`
			AdditionalWorkingDays          int64 `json:"additionalWorkingDays"`
			EstimatedTurnaroundWorkingDays int64 `json:"estimatedTurnaroundWorkingDays"`
			NewerServiceRevisionAvailable  bool  `json:"newerServiceRevisionAvailable"`
		} `json:"expectedBoundRev3"`
		ExpectedFreshRev4 struct {
			ServiceRevision                int64 `json:"serviceRevision"`
			BasePrice                      int64 `json:"basePrice"`
			AddOnsSubtotal                 int64 `json:"addOnsSubtotal"`
			TotalAmount                    int64 `json:"totalAmount"`
			AdditionalWorkingDays          int64 `json:"additionalWorkingDays"`
			EstimatedTurnaroundWorkingDays int64 `json:"estimatedTurnaroundWorkingDays"`
		} `json:"expectedFreshRev4"`
		ExpectedWrongAuthorizedRevision struct {
			ServiceRevision int64  `json:"serviceRevision"`
			Status          int    `json:"status"`
			Code            string `json:"code"`
		} `json:"expectedWrongAuthorizedRevision"`
		ExpectedStalePublicRevision struct {
			ServiceRevision int64  `json:"serviceRevision"`
			Status          int    `json:"status"`
			Code            string `json:"code"`
		} `json:"expectedStalePublicRevision"`
	} `json:"revisionImmutability"`
	DomainRejections []domainRejectionFixture `json:"domainRejections"`
}

func loadConformanceFixtures(t *testing.T) conformanceFixtures {
	t.Helper()
	_, thisFile, _, ok := runtime.Caller(0)
	require.True(t, ok, "resolve current test file path")
	fixturePath := filepath.Join(filepath.Dir(thisFile), "..", "..", "..", "..", "contracts", "pricing", "v2", "conformance-cases.json")
	raw, err := os.ReadFile(fixturePath)
	require.NoError(t, err, "read shared conformance fixtures")

	var fx conformanceFixtures
	require.NoError(t, json.Unmarshal(raw, &fx), "unmarshal shared conformance fixtures")
	return fx
}

func TestProjectPublicBasis_ConformanceAndInvariants(t *testing.T) {
	fx := loadConformanceFixtures(t)
	source := fx.Catalog[fx.PublicBasisProjection.SourceCatalog]

	projected, err := pricing.ProjectPublicBasis(source)
	require.NoError(t, err)
	assert.Equal(t, fx.PublicBasisProjection.ExpectedPublicBasis, projected)

	omittedGroups := make(map[uuid.UUID]struct{}, len(fx.PublicBasisProjection.OmittedGroupIDs))
	for _, id := range fx.PublicBasisProjection.OmittedGroupIDs {
		omittedGroups[id] = struct{}{}
	}
	omittedOptions := make(map[uuid.UUID]struct{}, len(fx.PublicBasisProjection.OmittedOptionIDs))
	for _, id := range fx.PublicBasisProjection.OmittedOptionIDs {
		omittedOptions[id] = struct{}{}
	}

	for _, g := range projected.AddOnGroups {
		_, isOmittedGroup := omittedGroups[g.GroupID]
		assert.False(t, isOmittedGroup, "public basis must omit quote_only group %s", g.GroupID)
		for _, opt := range g.Options {
			_, isOmittedOpt := omittedOptions[opt.AddOnID]
			assert.False(t, isOmittedOpt, "public basis must omit quote_only option %s", opt.AddOnID)
			assert.Equal(t, pricing.VisibilityClientSelectable, opt.Visibility)
		}
	}

	// Mutating the projected copy (including nested pointer-backed fields) must not mutate the immutable source basis.
	origAmount := source.AddOnGroups[0].Options[0].UnitRule.UnitAmount.Amount
	origLinkedOptionID := source.AddOnGroups[0].Options[0].LinkedFormChoice.OptionID
	origTurnaroundDays := *source.AddOnGroups[0].Options[1].AdditionalTurnaround.WorkingDaysPerUnit

	projected.AddOnGroups[0].Label = "mutated"
	projected.AddOnGroups[0].Options[0].UnitRule.UnitAmount.Amount = origAmount + 999
	projected.AddOnGroups[0].Options[0].LinkedFormChoice.OptionID = uuid.MustParse("99000000-0000-4000-8000-000000000399")
	*projected.AddOnGroups[0].Options[1].AdditionalTurnaround.WorkingDaysPerUnit = origTurnaroundDays + 9

	assert.NotEqual(t, "mutated", source.AddOnGroups[0].Label)
	assert.Equal(t, origAmount, source.AddOnGroups[0].Options[0].UnitRule.UnitAmount.Amount)
	assert.Equal(t, origLinkedOptionID, source.AddOnGroups[0].Options[0].LinkedFormChoice.OptionID)
	assert.Equal(t, origTurnaroundDays, *source.AddOnGroups[0].Options[1].AdditionalTurnaround.WorkingDaysPerUnit)

	// Verify JSON serialization omits private fields and uses exact contract keys.
	encoded, err := json.Marshal(projected)
	require.NoError(t, err)
	var raw map[string]any
	require.NoError(t, json.Unmarshal(encoded, &raw))
	assert.NotContains(t, raw, "agentGuidance")
	assert.NotContains(t, raw, "effectivePolicyRef")
}

func cloneBasis(t *testing.T, src pricing.ServiceBasis) pricing.ServiceBasis {
	t.Helper()
	b, err := json.Marshal(src)
	require.NoError(t, err)
	var out pricing.ServiceBasis
	require.NoError(t, json.Unmarshal(b, &out))
	return out
}

func TestProjectPublicBasis_RejectsInvalidCatalogInvariants(t *testing.T) {
	fx := loadConformanceFixtures(t)
	base := fx.Catalog["serviceRev3"]

	t.Run("duplicate groupId", func(t *testing.T) {
		bad := cloneBasis(t, base)
		bad.AddOnGroups = append(bad.AddOnGroups, bad.AddOnGroups[0])
		_, err := pricing.ProjectPublicBasis(bad)
		require.Error(t, err)
	})

	t.Run("duplicate addOnId", func(t *testing.T) {
		bad := cloneBasis(t, base)
		bad.AddOnGroups[1].Options = append(bad.AddOnGroups[1].Options, bad.AddOnGroups[0].Options[0])
		_, err := pricing.ProjectPublicBasis(bad)
		require.Error(t, err)
	})

	t.Run("duplicate linkedFormChoice", func(t *testing.T) {
		bad := cloneBasis(t, base)
		linked := *bad.AddOnGroups[0].Options[0].LinkedFormChoice
		bad.AddOnGroups[1].Options[0].LinkedFormChoice = &linked
		_, err := pricing.ProjectPublicBasis(bad)
		require.Error(t, err)
	})

	t.Run("quote_only option with linkedFormChoice", func(t *testing.T) {
		bad := cloneBasis(t, base)
		linked := *bad.AddOnGroups[0].Options[0].LinkedFormChoice
		linked.OptionID = uuid.MustParse("73000000-0000-4000-8000-000000000399")
		bad.AddOnGroups[2].Options[0].LinkedFormChoice = &linked
		_, err := pricing.ProjectPublicBasis(bad)
		require.Error(t, err)
	})

	t.Run("disabled turnaround with workingDaysPerUnit", func(t *testing.T) {
		bad := cloneBasis(t, base)
		days := int64(1)
		bad.AddOnGroups[0].Options[0].AdditionalTurnaround = pricing.AdditionalTurnaroundRule{
			Enabled:            false,
			WorkingDaysPerUnit: &days,
		}
		_, err := pricing.ProjectPublicBasis(bad)
		require.Error(t, err)
	})

	t.Run("enabled turnaround with zero workingDaysPerUnit", func(t *testing.T) {
		bad := cloneBasis(t, base)
		days := int64(0)
		bad.AddOnGroups[0].Options[1].AdditionalTurnaround = pricing.AdditionalTurnaroundRule{
			Enabled:            true,
			WorkingDaysPerUnit: &days,
		}
		_, err := pricing.ProjectPublicBasis(bad)
		require.Error(t, err)
	})
}

func assertProblemError(t *testing.T, err error, expectedStatus int, expectedCode string) {
	t.Helper()
	_ = extractProblemError(t, err, expectedStatus, expectedCode)
}

func extractProblemError(t *testing.T, err error, expectedStatus int, expectedCode string) *pricing.ProblemError {
	t.Helper()
	require.Error(t, err)
	var prob *pricing.ProblemError
	require.True(t, errors.As(err, &prob), "expected *pricing.ProblemError, got %T: %v", err, err)
	assert.Equal(t, "about:blank", prob.Type)
	assert.NotEmpty(t, prob.Title)
	assert.Equal(t, expectedStatus, prob.Status)
	assert.Equal(t, expectedCode, prob.Code)
	return prob
}

func assertExpectedAddOnLines(t *testing.T, lines []pricing.CalculatedAddOnLine, expected map[string]expectedLineFixture) {
	t.Helper()
	byID := make(map[string]pricing.CalculatedAddOnLine, len(lines))
	for _, line := range lines {
		byID[line.AddOnID.String()] = line
	}
	for id, exp := range expected {
		actual, ok := byID[id]
		require.True(t, ok, "missing calculated line for addOnId %s", id)
		assert.Equal(t, exp.ResolvedUnitAmount, actual.ResolvedUnitAmount.Amount)
		assert.Equal(t, exp.Quantity, actual.Quantity)
		assert.Equal(t, exp.LineAmount, actual.LineAmount.Amount)
		assert.Equal(t, exp.AdditionalWorkingDaysPerUnit, actual.AdditionalWorkingDaysPerUnit)
		assert.Equal(t, exp.AdditionalWorkingDays, actual.AdditionalWorkingDays)
		if exp.SelectionSource != "" {
			assert.Equal(t, exp.SelectionSource, actual.SelectionSource)
		}
		if exp.AdditionalTurnaroundEnabled != nil {
			assert.Equal(t, *exp.AdditionalTurnaroundEnabled, actual.AdditionalTurnaroundEnabled)
		}
		if exp.Visibility != "" {
			assert.Equal(t, exp.Visibility, actual.Visibility)
		}
	}
}

func TestCalculatePublicEstimate_OrderInvarianceAndNoCompounding(t *testing.T) {
	fx := loadConformanceFixtures(t)
	basis := fx.Catalog[fx.OrderInvariance.Catalog]
	exp := fx.OrderInvariance.Expected

	resAB, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: basis.ServiceRevision,
		Answers:         fx.OrderInvariance.Answers,
		Selections:      fx.OrderInvariance.Orders.AB,
	})
	require.NoError(t, err)

	resBA, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: basis.ServiceRevision,
		Answers:         fx.OrderInvariance.Answers,
		Selections:      fx.OrderInvariance.Orders.BA,
	})
	require.NoError(t, err)

	assert.Equal(t, resAB, resBA, "selection order must not change totals, Working Days, or canonical line ordering")
	assert.Equal(t, pricing.PathPublicEstimate, resAB.Path)
	assert.Equal(t, pricing.CommitmentNonBindingEstimate, resAB.Commitment)
	assert.Equal(t, fx.Policy, resAB.PricingBasis)
	assert.Equal(t, exp.ServiceRevision, resAB.ServiceRevision)
	assert.Equal(t, exp.BasePrice, resAB.BasePrice)
	assert.Equal(t, exp.AddOnsSubtotal, resAB.AddOnsSubtotal)
	assert.Equal(t, exp.TotalAmount, resAB.TotalAmount)
	assert.NotEqual(t, exp.CompoundedWrongTotal, resAB.TotalAmount.Amount)
	assert.Equal(t, exp.BaseEstimatedTurnaroundWorkingDays, resAB.BaseEstimatedTurnaroundWorkingDays)
	assert.Equal(t, exp.AdditionalWorkingDays, resAB.AdditionalWorkingDays)
	assert.Equal(t, exp.EstimatedTurnaroundWorkingDays, resAB.EstimatedTurnaroundWorkingDays)

	gotIDs := make([]uuid.UUID, 0, len(resAB.AddOnLines))
	for _, line := range resAB.AddOnLines {
		gotIDs = append(gotIDs, line.AddOnID)
	}
	assert.Equal(t, exp.CanonicalAddOnIDs, gotIDs)
}

func TestCalculatePublicEstimate_CalculationCases(t *testing.T) {
	fx := loadConformanceFixtures(t)
	ran := 0
	for _, tc := range fx.CalculationCases {
		if tc.Path != "public_estimate" {
			continue
		}
		ran++
		t.Run(tc.ID, func(t *testing.T) {
			basis := fx.Catalog[tc.Catalog]
			res, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
				ServiceRevision: tc.Request.ServiceRevision,
				IntendedUse:     tc.Request.IntendedUse,
				Answers:         tc.Request.Answers,
				Selections:      tc.Request.Selections,
			})
			require.NoError(t, err)
			assert.Equal(t, pricing.PathPublicEstimate, res.Path)
			assert.Equal(t, pricing.CommitmentNonBindingEstimate, res.Commitment)
			assert.Equal(t, fx.Policy, res.PricingBasis)
			assert.Equal(t, tc.Expected.ServiceRevision, res.ServiceRevision)
			assert.Equal(t, tc.Expected.AddOnsSubtotal, res.AddOnsSubtotal.Amount)
			assert.Equal(t, tc.Expected.TotalAmount, res.TotalAmount.Amount)
			assert.Equal(t, tc.Expected.AdditionalWorkingDays, res.AdditionalWorkingDays)
			assert.Equal(t, tc.Expected.EstimatedTurnaroundWorkingDays, res.EstimatedTurnaroundWorkingDays)
			assertExpectedAddOnLines(t, res.AddOnLines, tc.Expected.LinesByAddOnID)
		})
	}
	require.GreaterOrEqual(t, ran, 4, "must run all public calculation cases from shared conformance fixtures")
}

func TestCalculatePublicEstimate_RequiredQuoteOnlyGroupIgnored(t *testing.T) {
	fx := loadConformanceFixtures(t)
	basis := cloneBasis(t, fx.Catalog["serviceRev3"])
	basis.AddOnGroups[2].Required = true

	res, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: basis.ServiceRevision,
		Answers:         fx.OrderInvariance.Answers,
		Selections:      []pricing.BriefAddOnSelection{},
	})
	require.NoError(t, err)
	assert.Equal(t, int64(500000), res.TotalAmount.Amount)
	assert.Len(t, res.AddOnLines, 1)
}

func TestCalculatePublicEstimate_RevisionConflictAndFreshRev4(t *testing.T) {
	fx := loadConformanceFixtures(t)
	rev := fx.RevisionImmutability
	rev4 := fx.Catalog["serviceRev4"]

	_, err := pricing.CalculatePublicEstimate(rev4, rev.CurrentCatalogRevision, pricing.PublicEstimateRequest{
		ServiceRevision: rev.ExpectedStalePublicRevision.ServiceRevision,
		Answers:         rev.Answers,
		Selections:      rev.Selections,
	})
	assertProblemError(t, err, rev.ExpectedStalePublicRevision.Status, rev.ExpectedStalePublicRevision.Code)

	fresh, err := pricing.CalculatePublicEstimate(rev4, rev.CurrentCatalogRevision, pricing.PublicEstimateRequest{
		ServiceRevision: rev.ExpectedFreshRev4.ServiceRevision,
		Answers:         rev.Answers,
		Selections:      rev.Selections,
	})
	require.NoError(t, err)
	assert.Equal(t, rev.ExpectedFreshRev4.ServiceRevision, fresh.ServiceRevision)
	assert.Equal(t, rev.ExpectedFreshRev4.BasePrice, fresh.BasePrice.Amount)
	assert.Equal(t, rev.ExpectedFreshRev4.AddOnsSubtotal, fresh.AddOnsSubtotal.Amount)
	assert.Equal(t, rev.ExpectedFreshRev4.TotalAmount, fresh.TotalAmount.Amount)
	assert.Equal(t, rev.ExpectedFreshRev4.AdditionalWorkingDays, fresh.AdditionalWorkingDays)
	assert.Equal(t, rev.ExpectedFreshRev4.EstimatedTurnaroundWorkingDays, fresh.EstimatedTurnaroundWorkingDays)
}

func TestCalculatePublicEstimate_DomainRejectionsAndNonDisclosingPrivacy(t *testing.T) {
	fx := loadConformanceFixtures(t)
	problems := make(map[string]*pricing.ProblemError)
	ran := 0
	for _, tc := range fx.DomainRejections {
		if tc.Path != "public_estimate" {
			continue
		}
		ran++
		t.Run(tc.ID, func(t *testing.T) {
			basis := fx.Catalog[tc.Catalog]
			_, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
				ServiceRevision: tc.Request.ServiceRevision,
				IntendedUse:     tc.Request.IntendedUse,
				Answers:         tc.Request.Answers,
				Selections:      tc.Request.Selections,
			})
			problems[tc.ID] = extractProblemError(t, err, tc.ExpectedStatus, tc.ExpectedCode)
		})
	}
	require.GreaterOrEqual(t, ran, 14, "must run all public domain rejections from shared conformance fixtures")
	assert.Equal(
		t,
		problems["public_reject_quote_only_non_disclosing"],
		problems["public_reject_unknown_addon_non_disclosing"],
		"unknown and private quote_only IDs must produce identical non-disclosing denial",
	)
}

func TestCalculatePublicEstimate_RejectsWireBoundsAndExactDuplicates(t *testing.T) {
	fx := loadConformanceFixtures(t)
	basis := fx.Catalog["serviceRev3"]
	optID := uuid.MustParse("71000000-0000-4000-8000-000000000305")

	t.Run("zero quantity", func(t *testing.T) {
		_, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections:      []pricing.BriefAddOnSelection{{AddOnID: optID, Quantity: 0}},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("unsafe quantity above MaxSafeInt", func(t *testing.T) {
		_, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections:      []pricing.BriefAddOnSelection{{AddOnID: optID, Quantity: pricing.MaxSafeInt + 1}},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("exact duplicate selection entry", func(t *testing.T) {
		_, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections: []pricing.BriefAddOnSelection{
				{AddOnID: optID, Quantity: 1},
				{AddOnID: optID, Quantity: 1},
			},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("exact duplicate answer entry", func(t *testing.T) {
		_, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
			ServiceRevision: basis.ServiceRevision,
			Answers:         []pricing.BriefAnswerInput{fx.OrderInvariance.Answers[0], fx.OrderInvariance.Answers[0]},
			Selections:      []pricing.BriefAddOnSelection{},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})
}

func TestCalculateAuthorizedAndWorkerQuote_OrderInvarianceAndParity(t *testing.T) {
	fx := loadConformanceFixtures(t)
	basis := fx.Catalog[fx.OrderInvariance.Catalog]
	exp := fx.OrderInvariance.Expected
	calcID := uuid.MustParse("60000000-0000-4000-8000-000000000310")

	pubAB, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
		ServiceRevision: basis.ServiceRevision,
		Answers:         fx.OrderInvariance.Answers,
		Selections:      fx.OrderInvariance.Orders.AB,
	})
	require.NoError(t, err)

	authAB, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
		CalculationID:          calcID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       basis.ServiceID,
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections:      fx.OrderInvariance.Orders.AB,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.NoError(t, err)

	authBA, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
		CalculationID:          calcID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       basis.ServiceID,
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections:      fx.OrderInvariance.Orders.BA,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.NoError(t, err)

	workerAB, err := pricing.CalculateWorkerQuote(basis, pricing.WorkerQuoteInput{
		CalculationID:          calcID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request: pricing.WorkerQuoteRequest{
			ServiceID:       basis.ServiceID,
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections:      fx.OrderInvariance.Orders.AB,
		},
	})
	require.NoError(t, err)

	workerBA, err := pricing.CalculateWorkerQuote(basis, pricing.WorkerQuoteInput{
		CalculationID:          calcID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request: pricing.WorkerQuoteRequest{
			ServiceID:       basis.ServiceID,
			ServiceRevision: basis.ServiceRevision,
			Answers:         fx.OrderInvariance.Answers,
			Selections:      fx.OrderInvariance.Orders.BA,
		},
	})
	require.NoError(t, err)

	assert.Equal(t, authAB, authBA)
	assert.Equal(t, workerAB, workerBA)
	assert.Equal(t, authAB, workerAB, "authorized and worker Quotes must match exactly when no custom items are confirmed")

	assert.Equal(t, pricing.PathAuthorizedQuote, authAB.Path)
	assert.Equal(t, pricing.CommitmentQuoteNotProposal, authAB.Commitment)
	assert.False(t, authAB.CatalogMutated)
	assert.Equal(t, pricing.QuoteCalculationRef{Kind: pricing.RefKindQuoteCalculation, ID: calcID}, authAB.QuoteRef)
	assert.Equal(t, basis.EffectivePolicyRef, authAB.EffectivePolicyRef)
	assert.False(t, authAB.NewerServiceRevisionAvailable)

	assert.Equal(t, pubAB.AddOnLines, authAB.AddOnLines)
	assert.Equal(t, pubAB.AddOnsSubtotal, authAB.AddOnsSubtotal)
	assert.Equal(t, pubAB.TotalAmount, authAB.TotalAmount)
	assert.Equal(t, pubAB.AdditionalWorkingDays, authAB.AdditionalWorkingDays)
	assert.Equal(t, pubAB.EstimatedTurnaroundWorkingDays, authAB.EstimatedTurnaroundWorkingDays)
	assert.Equal(t, exp.TotalAmount, authAB.TotalAmount)
	assert.Equal(t, exp.CustomItemsSubtotal, authAB.CustomItemsSubtotal)
}

func TestCalculateAuthorizedQuote_CalculationCasesAndRequiredQuoteOnlyGroup(t *testing.T) {
	fx := loadConformanceFixtures(t)
	ran := 0
	for _, tc := range fx.CalculationCases {
		if tc.Path != "authorized_quote" {
			continue
		}
		ran++
		t.Run(tc.ID, func(t *testing.T) {
			basis := fx.Catalog[tc.Catalog]
			res, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
				CalculationID:          tc.CalculationID,
				CommissionID:           fx.IDs.CommissionID,
				BoundServiceRevision:   basis.ServiceRevision,
				CurrentCatalogRevision: basis.ServiceRevision,
				Request:                tc.Request,
			})
			require.NoError(t, err)
			assert.Equal(t, tc.Expected.ServiceRevision, res.ServiceRevision)
			assert.Equal(t, tc.Expected.AddOnsSubtotal, res.AddOnsSubtotal.Amount)
			assert.Equal(t, tc.Expected.CustomItemsSubtotal, res.CustomItemsSubtotal.Amount)
			assert.Equal(t, tc.Expected.TotalAmount, res.TotalAmount.Amount)
			assert.Equal(t, tc.Expected.AdditionalWorkingDays, res.AdditionalWorkingDays)
			assert.Equal(t, tc.Expected.EstimatedTurnaroundWorkingDays, res.EstimatedTurnaroundWorkingDays)
			assertExpectedAddOnLines(t, res.AddOnLines, tc.Expected.LinesByAddOnID)
		})
	}
	require.GreaterOrEqual(t, ran, 1, "must run authorized calculation cases from shared conformance fixtures")

	t.Run("required quote_only group enforced on authorized and worker paths", func(t *testing.T) {
		basis := cloneBasis(t, fx.Catalog["serviceRev3"])
		basis.AddOnGroups[2].Required = true

		calcID := uuid.MustParse("60000000-0000-4000-8000-000000000391")
		_, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
			CalculationID:          calcID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   basis.ServiceRevision,
			CurrentCatalogRevision: basis.ServiceRevision,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       basis.ServiceID,
				ServiceRevision: basis.ServiceRevision,
				Answers:         fx.OrderInvariance.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeMissingRequiredAddOnGroup)

		_, err = pricing.CalculateWorkerQuote(basis, pricing.WorkerQuoteInput{
			CalculationID:          calcID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   basis.ServiceRevision,
			CurrentCatalogRevision: basis.ServiceRevision,
			Request: pricing.WorkerQuoteRequest{
				ServiceID:       basis.ServiceID,
				ServiceRevision: basis.ServiceRevision,
				Answers:         fx.OrderInvariance.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
			},
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeMissingRequiredAddOnGroup)

		res, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
			CalculationID:          uuid.MustParse("60000000-0000-4000-8000-000000000392"),
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   basis.ServiceRevision,
			CurrentCatalogRevision: basis.ServiceRevision,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       basis.ServiceID,
				ServiceRevision: basis.ServiceRevision,
				Answers:         fx.OrderInvariance.Answers,
				Selections:      []pricing.BriefAddOnSelection{{AddOnID: fx.IDs.QuoteOnlyOptionID, Quantity: 1}},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
		})
		require.NoError(t, err)
		assert.Equal(t, int64(700000), res.TotalAmount.Amount)
	})
}

func TestCalculateAuthorizedQuote_IntendedUseAndUndocumentedConditions(t *testing.T) {
	fx := loadConformanceFixtures(t)
	sc := fx.IntendedUseAndUndocumentedCondition
	basis := fx.Catalog[sc.Catalog]

	var firstAuth pricing.AuthorizedQuoteResult
	var firstPub pricing.PublicEstimateResult
	for i, intendedUse := range sc.IntendedUseVariants {
		pubRes, err := pricing.CalculatePublicEstimate(basis, basis.ServiceRevision, pricing.PublicEstimateRequest{
			ServiceRevision: basis.ServiceRevision,
			IntendedUse:     intendedUse,
			Answers:         sc.Answers,
			Selections:      sc.Selections,
		})
		require.NoError(t, err)

		authRes, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
			CalculationID:          sc.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   basis.ServiceRevision,
			CurrentCatalogRevision: basis.ServiceRevision,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       basis.ServiceID,
				ServiceRevision: basis.ServiceRevision,
				IntendedUse:     intendedUse,
				Answers:         sc.Answers,
				Selections:      sc.Selections,
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
			UndocumentedConditions: sc.UndocumentedConditions,
		})
		require.NoError(t, err)
		assert.Equal(t, sc.Expected.TotalAmount, authRes.TotalAmount.Amount)
		assert.Equal(t, sc.Expected.AddOnsSubtotal, authRes.AddOnsSubtotal.Amount)
		assert.Equal(t, sc.Expected.CustomItemsSubtotal, authRes.CustomItemsSubtotal.Amount)
		assert.Equal(t, sc.Expected.AdditionalWorkingDays, authRes.AdditionalWorkingDays)
		assert.Equal(t, sc.Expected.EstimatedTurnaroundWorkingDays, authRes.EstimatedTurnaroundWorkingDays)
		assert.Equal(t, sc.UndocumentedConditions, authRes.UndocumentedConditions)

		if i == 0 {
			firstAuth = authRes
			firstPub = pubRes
		} else {
			assert.Equal(t, firstAuth, authRes)
			assert.Equal(t, firstPub, pubRes)
		}
	}
}

func TestCalculateAuthorizedQuote_PolicySuggestionLifecycleAndCatalogImmutability(t *testing.T) {
	fx := loadConformanceFixtures(t)
	life := fx.PolicySuggestionLifecycle
	basis := fx.Catalog[life.Catalog]

	basisSnapshotBefore, err := json.Marshal(basis)
	require.NoError(t, err)

	beforeRes, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
		CalculationID:          life.BeforeConfirmation.CalculationID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request:                life.BeforeConfirmation.Request,
		PolicySuggestions: append(
			append([]pricing.PolicyChargeSuggestion(nil), life.BeforeConfirmation.PolicySuggestions...),
			life.DismissedSample,
		),
	})
	require.NoError(t, err)
	assert.Equal(t, life.BeforeConfirmation.Expected.TotalAmount, beforeRes.TotalAmount.Amount)
	assert.Equal(t, life.BeforeConfirmation.Expected.CustomItemsSubtotal, beforeRes.CustomItemsSubtotal.Amount)
	assert.Empty(t, beforeRes.CustomItems)
	assert.False(t, beforeRes.CatalogMutated)
	require.Len(t, beforeRes.PolicySuggestions, 2)
	assert.Equal(t, pricing.SuggestionStatusPendingConfirmation, beforeRes.PolicySuggestions[0].Status)
	assert.False(t, beforeRes.PolicySuggestions[0].IncludedInTotal)
	assert.Nil(t, beforeRes.PolicySuggestions[0].ConfirmedItemID)
	assert.Equal(t, pricing.SuggestionStatusDismissed, beforeRes.PolicySuggestions[1].Status)

	// Transition pending_confirmation -> confirmed when matching confirmed custom item is supplied.
	transitionedRes, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
		CalculationID:          life.AfterConfirmation.CalculationID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request:                life.AfterConfirmation.Request,
		PolicySuggestions:      life.BeforeConfirmation.PolicySuggestions,
	})
	require.NoError(t, err)
	assert.Equal(t, life.AfterConfirmation.Expected.ServiceRevision, transitionedRes.ServiceRevision)
	assert.Equal(t, life.AfterConfirmation.Expected.CustomItemsSubtotal, transitionedRes.CustomItemsSubtotal.Amount)
	assert.Equal(t, life.AfterConfirmation.Expected.TotalAmount, transitionedRes.TotalAmount.Amount)
	assert.False(t, transitionedRes.CatalogMutated)
	require.Len(t, transitionedRes.CustomItems, 1)
	assert.Equal(t, pricing.CustomItemScopeCommissionOnly, transitionedRes.CustomItems[0].Scope)
	assert.Equal(t, pricing.CatalogMutationNone, transitionedRes.CustomItems[0].CatalogMutation)
	assert.True(t, transitionedRes.CustomItems[0].ConfirmedByDesigner)
	require.Len(t, transitionedRes.PolicySuggestions, 1)
	assert.Equal(t, pricing.SuggestionStatusConfirmed, transitionedRes.PolicySuggestions[0].Status)
	assert.False(t, transitionedRes.PolicySuggestions[0].IncludedInTotal)
	require.NotNil(t, transitionedRes.PolicySuggestions[0].ConfirmedItemID)
	assert.Equal(t, transitionedRes.CustomItems[0].ItemID, *transitionedRes.PolicySuggestions[0].ConfirmedItemID)

	// Already-confirmed stage produces identical result.
	afterRes, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
		CalculationID:          life.AfterConfirmation.CalculationID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   basis.ServiceRevision,
		CurrentCatalogRevision: basis.ServiceRevision,
		Request:                life.AfterConfirmation.Request,
		PolicySuggestions:      life.AfterConfirmation.PolicySuggestions,
	})
	require.NoError(t, err)
	assert.Equal(t, transitionedRes, afterRes)

	// Catalog basis must remain completely unchanged.
	basisSnapshotAfter, err := json.Marshal(basis)
	require.NoError(t, err)
	assert.JSONEq(t, string(basisSnapshotBefore), string(basisSnapshotAfter))

	// JSON pointers used by messaging v2 CalculationLine citations resolve cleanly.
	encoded, err := json.Marshal(afterRes)
	require.NoError(t, err)
	var doc map[string]any
	require.NoError(t, json.Unmarshal(encoded, &doc))
	assert.Equal(t, map[string]any{"currency": "IDR", "amount": float64(650000)}, doc["totalAmount"])
	assert.Equal(t, map[string]any{"currency": "IDR", "amount": float64(0)}, doc["addOnsSubtotal"])
	assert.Equal(t, map[string]any{"currency": "IDR", "amount": float64(150000)}, doc["customItemsSubtotal"])
	assert.Equal(t, float64(5), doc["estimatedTurnaroundWorkingDays"])
	addOnLines, ok := doc["addOnLines"].([]any)
	require.True(t, ok)
	require.Len(t, addOnLines, 1)
	firstLine, ok := addOnLines[0].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, map[string]any{"currency": "IDR", "amount": float64(0)}, firstLine["lineAmount"])
}

func TestCalculateAuthorizedQuote_RevisionImmutabilityAndMismatch(t *testing.T) {
	fx := loadConformanceFixtures(t)
	rev := fx.RevisionImmutability
	rev3 := fx.Catalog["serviceRev3"]

	boundRes, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
		CalculationID:          rev.BoundQuoteCalculationID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   rev.BoundRevision,
		CurrentCatalogRevision: rev.CurrentCatalogRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       rev3.ServiceID,
			ServiceRevision: rev.BoundRevision,
			Answers:         rev.Answers,
			Selections:      rev.Selections,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	require.NoError(t, err)
	assert.Equal(t, rev.ExpectedBoundRev3.ServiceRevision, boundRes.ServiceRevision)
	assert.Equal(t, rev.ExpectedBoundRev3.BasePrice, boundRes.BasePrice.Amount)
	assert.Equal(t, rev.ExpectedBoundRev3.AddOnsSubtotal, boundRes.AddOnsSubtotal.Amount)
	assert.Equal(t, rev.ExpectedBoundRev3.TotalAmount, boundRes.TotalAmount.Amount)
	assert.Equal(t, rev.ExpectedBoundRev3.AdditionalWorkingDays, boundRes.AdditionalWorkingDays)
	assert.Equal(t, rev.ExpectedBoundRev3.EstimatedTurnaroundWorkingDays, boundRes.EstimatedTurnaroundWorkingDays)
	assert.Equal(t, rev.ExpectedBoundRev3.NewerServiceRevisionAvailable, boundRes.NewerServiceRevisionAvailable)

	_, err = pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
		CalculationID:          rev.BoundQuoteCalculationID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   rev.BoundRevision,
		CurrentCatalogRevision: rev.CurrentCatalogRevision,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       rev3.ServiceID,
			ServiceRevision: rev.ExpectedWrongAuthorizedRevision.ServiceRevision,
			Answers:         rev.Answers,
			Selections:      rev.Selections,
			CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
		},
	})
	assertProblemError(t, err, rev.ExpectedWrongAuthorizedRevision.Status, rev.ExpectedWrongAuthorizedRevision.Code)

	// Worker path also enforces bound revision without silent rebasing.
	_, err = pricing.CalculateWorkerQuote(rev3, pricing.WorkerQuoteInput{
		CalculationID:          rev.BoundQuoteCalculationID,
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   rev.BoundRevision,
		CurrentCatalogRevision: rev.CurrentCatalogRevision,
		Request: pricing.WorkerQuoteRequest{
			ServiceID:       rev3.ServiceID,
			ServiceRevision: rev.ExpectedWrongAuthorizedRevision.ServiceRevision,
			Answers:         rev.Answers,
			Selections:      rev.Selections,
		},
	})
	assertProblemError(t, err, rev.ExpectedWrongAuthorizedRevision.Status, rev.ExpectedWrongAuthorizedRevision.Code)
}

func TestCalculateAuthorizedQuote_DomainAndValidationRejections(t *testing.T) {
	fx := loadConformanceFixtures(t)
	ran := 0
	for _, tc := range fx.DomainRejections {
		if tc.Path != "authorized_quote" {
			continue
		}
		ran++
		t.Run(tc.ID, func(t *testing.T) {
			basis := fx.Catalog[tc.Catalog]
			_, err := pricing.CalculateAuthorizedQuote(basis, pricing.AuthorizedQuoteInput{
				CalculationID:          uuid.MustParse("60000000-0000-4000-8000-000000000399"),
				CommissionID:           fx.IDs.CommissionID,
				BoundServiceRevision:   basis.ServiceRevision,
				CurrentCatalogRevision: basis.ServiceRevision,
				Request:                tc.Request,
			})
			assertProblemError(t, err, tc.ExpectedStatus, tc.ExpectedCode)
		})
	}
	require.GreaterOrEqual(t, ran, 3, "must run all authorized domain rejections from shared conformance fixtures")

	rev3 := fx.Catalog["serviceRev3"]
	life := fx.PolicySuggestionLifecycle

	t.Run("confirmed suggestion without matching custom item fails", func(t *testing.T) {
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.BeforeConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
			PolicySuggestions: life.AfterConfirmation.PolicySuggestions,
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeInvalidAddOnSelection)
	})

	t.Run("unconfirmed custom item rejected with 400 invalid_request", func(t *testing.T) {
		item := life.AfterConfirmation.Request.CustomItems[0]
		item.ConfirmedByDesigner = false
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{item},
			},
			PolicySuggestions: life.BeforeConfirmation.PolicySuggestions,
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("custom item attempting catalog mutation rejected with 400 invalid_request", func(t *testing.T) {
		item := life.AfterConfirmation.Request.CustomItems[0]
		item.CatalogMutation = "update_service"
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{item},
			},
			PolicySuggestions: life.BeforeConfirmation.PolicySuggestions,
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("worker path rejects missing required group with 422", func(t *testing.T) {
		_, err := pricing.CalculateWorkerQuote(rev3, pricing.WorkerQuoteInput{
			CalculationID:          uuid.MustParse("60000000-0000-4000-8000-000000000390"),
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.WorkerQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         []pricing.BriefAnswerInput{},
				Selections:      []pricing.BriefAddOnSelection{},
			},
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeMissingRequiredAddOnGroup)
	})

	t.Run("worker path rejects foreign currency catalog option with 422 currency_mismatch", func(t *testing.T) {
		mismatchBasis := fx.Catalog["currencyMismatchServiceRev1"]
		_, err := pricing.CalculateWorkerQuote(mismatchBasis, pricing.WorkerQuoteInput{
			CalculationID:          uuid.MustParse("60000000-0000-4000-8000-000000000393"),
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   1,
			CurrentCatalogRevision: 1,
			Request: pricing.WorkerQuoteRequest{
				ServiceID:       mismatchBasis.ServiceID,
				ServiceRevision: 1,
				Answers:         []pricing.BriefAnswerInput{},
				Selections:      []pricing.BriefAddOnSelection{{AddOnID: uuid.MustParse("71000000-0000-4000-8000-000000000341"), Quantity: 1}},
			},
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeCurrencyMismatch)
	})

	t.Run("serviceId mismatch returns 409 service_revision_mismatch", func(t *testing.T) {
		wrongServiceID := uuid.MustParse("99000000-0000-4000-8000-000000000303")
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       wrongServiceID,
				ServiceRevision: 3,
				Answers:         life.BeforeConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
		})
		assertProblemError(t, err, http.StatusConflict, pricing.CodeServiceRevisionMismatch)
	})

	t.Run("suggestion reconciliation rejects dismissed link, unknown sourceSuggestionId, duplicate sourceSuggestionId, includedInTotal true, and missing ServicePolicy citation", func(t *testing.T) {
		item := life.AfterConfirmation.Request.CustomItems[0]

		// Linking a dismissed suggestion fails with 422 invalid_addon_selection.
		dismissedLink := item
		dismissedID := life.DismissedSample.SuggestionID
		dismissedLink.SourceSuggestionID = &dismissedID
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{dismissedLink},
			},
			PolicySuggestions: []pricing.PolicyChargeSuggestion{life.DismissedSample},
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeInvalidAddOnSelection)

		// Unknown sourceSuggestionId fails with 422 invalid_addon_selection.
		unknownSugg := uuid.MustParse("99000000-0000-4000-8000-000000000301")
		unknownLink := item
		unknownLink.SourceSuggestionID = &unknownSugg
		_, err = pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{unknownLink},
			},
			PolicySuggestions: life.BeforeConfirmation.PolicySuggestions,
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeInvalidAddOnSelection)

		// Two custom items targeting the same sourceSuggestionId fail with 422 duplicate_addon_selection.
		secondItem := item
		secondItem.ItemID = uuid.MustParse("75000000-0000-4000-8000-000000000302")
		_, err = pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{item, secondItem},
			},
			PolicySuggestions: life.BeforeConfirmation.PolicySuggestions,
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeDuplicateAddOnSelection)

		// Suggestion claiming includedInTotal=true fails with 400 invalid_request.
		badIncluded := life.BeforeConfirmation.PolicySuggestions[0]
		badIncluded.IncludedInTotal = true
		_, err = pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.BeforeConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
			PolicySuggestions: []pricing.PolicyChargeSuggestion{badIncluded},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)

		// Suggestion citing only Brief (missing ServicePolicy citation) fails with 400 invalid_request.
		badCite := life.BeforeConfirmation.PolicySuggestions[0]
		rev1 := int64(1)
		badCite.Citations = []pricing.Citation{{
			Source:  pricing.CitationSource{Kind: "Brief", ID: uuid.MustParse("20000000-0000-4000-8000-000000000304"), Revision: &rev1},
			Locator: pricing.CitationLocator{Kind: "Field", Pointer: "/description"},
		}}
		_, err = pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.BeforeConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{},
			},
			PolicySuggestions: []pricing.PolicyChargeSuggestion{badCite},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})
}

func TestConformanceFixtures_AllCasesCoveredAndJSONArraysNonNull(t *testing.T) {
	fx := loadConformanceFixtures(t)

	// Confirm every calculationCase and domainRejection in the shared fixture belongs to a tested path.
	for _, tc := range fx.CalculationCases {
		assert.Contains(t, []string{"public_estimate", "authorized_quote"}, tc.Path, "unhandled calculationCase path for %s", tc.ID)
	}
	for _, tc := range fx.DomainRejections {
		assert.Contains(t, []string{"public_estimate", "authorized_quote"}, tc.Path, "unhandled domainRejection path for %s", tc.ID)
	}

	// Verify empty arrays serialize as JSON [] rather than null, and percentage custom items follow exact rounding + non-compounding.
	roundingBasis := fx.Catalog["roundingServiceRev1"]
	pubEmpty, err := pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
		ServiceRevision: 1,
		Answers:         []pricing.BriefAnswerInput{},
		Selections:      []pricing.BriefAddOnSelection{},
	})
	require.NoError(t, err)
	pubJSON, err := json.Marshal(pubEmpty)
	require.NoError(t, err)
	assert.Contains(t, string(pubJSON), `"addOnLines":[]`)

	bps := int64(1000)
	days := int64(2)
	authWithPctCustom, err := pricing.CalculateAuthorizedQuote(roundingBasis, pricing.AuthorizedQuoteInput{
		CalculationID:          uuid.MustParse("60000000-0000-4000-8000-000000000395"),
		CommissionID:           fx.IDs.CommissionID,
		BoundServiceRevision:   1,
		CurrentCatalogRevision: 1,
		Request: pricing.AuthorizedQuoteRequest{
			ServiceID:       roundingBasis.ServiceID,
			ServiceRevision: 1,
			Answers:         []pricing.BriefAnswerInput{},
			Selections:      []pricing.BriefAddOnSelection{{AddOnID: uuid.MustParse("71000000-0000-4000-8000-000000000311"), Quantity: 2}},
			CustomItems: []pricing.ConfirmedCustomQuoteItemInput{{
				ItemID:               uuid.MustParse("75000000-0000-4000-8000-000000000395"),
				Label:                "Custom 10% specialist pass",
				UnitRule:             pricing.UnitRule{Kind: pricing.UnitRuleKindPercentage, BasisPoints: &bps},
				Quantity:             2,
				AdditionalTurnaround: pricing.AdditionalTurnaroundRule{Enabled: true, WorkingDaysPerUnit: &days},
				ConfirmedByDesigner:  true,
				CatalogMutation:      pricing.CatalogMutationNone,
			}},
		},
	})
	require.NoError(t, err)
	// Base 50005 + Add-on (5001 * 2 = 10002) + Custom (5001 * 2 = 10002, never compounded on 60007) = 70009.
	assert.Equal(t, int64(10002), authWithPctCustom.AddOnsSubtotal.Amount)
	assert.Equal(t, int64(10002), authWithPctCustom.CustomItemsSubtotal.Amount)
	assert.Equal(t, int64(70009), authWithPctCustom.TotalAmount.Amount)
	assert.Equal(t, int64(4), authWithPctCustom.AdditionalWorkingDays)
	assert.Equal(t, int64(8), authWithPctCustom.EstimatedTurnaroundWorkingDays)

	authJSON, err := json.Marshal(authWithPctCustom)
	require.NoError(t, err)
	assert.Contains(t, string(authJSON), `"policySuggestions":[]`)
	assert.Contains(t, string(authJSON), `"undocumentedConditions":[]`)
}

func TestValidationOrderingAndEdgeCaseRejections(t *testing.T) {
	fx := loadConformanceFixtures(t)
	rev3 := fx.Catalog["serviceRev3"]
	rev4 := fx.Catalog["serviceRev4"]
	life := fx.PolicySuggestionLifecycle
	optID := uuid.MustParse("71000000-0000-4000-8000-000000000305")
	fieldID := uuid.MustParse("72000000-0000-4000-8000-000000000301")

	t.Run("wire invalid selection returns 400 before 409 stale revision on public estimate", func(t *testing.T) {
		_, err := pricing.CalculatePublicEstimate(rev4, 4, pricing.PublicEstimateRequest{
			ServiceRevision: 3, // stale
			Answers:         []pricing.BriefAnswerInput{},
			Selections:      []pricing.BriefAddOnSelection{{AddOnID: optID, Quantity: 0}}, // invalid wire
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("wire invalid custom item returns 400 before 422 missing required group or 409 revision mismatch", func(t *testing.T) {
		badItem := life.AfterConfirmation.Request.CustomItems[0]
		badItem.ConfirmedByDesigner = false

		// Missing required group (422) + invalid custom item (400) -> must return 400.
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         []pricing.BriefAnswerInput{},
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{badItem},
			},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)

		// Wrong revision (409) + invalid custom item (400) -> must return 400.
		_, err = pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 4,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 4,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     []pricing.ConfirmedCustomQuoteItemInput{badItem},
			},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
	})

	t.Run("JSON null rejected for number answer and unsupported answer type points to /type", func(t *testing.T) {
		_, err := pricing.CalculatePublicEstimate(rev3, 3, pricing.PublicEstimateRequest{
			ServiceRevision: 3,
			Answers: []pricing.BriefAnswerInput{
				{FieldID: fieldID, Type: "number", Value: json.RawMessage("null")},
			},
			Selections: []pricing.BriefAddOnSelection{},
		})
		assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)

		_, err = pricing.CalculatePublicEstimate(rev3, 3, pricing.PublicEstimateRequest{
			ServiceRevision: 3,
			Answers: []pricing.BriefAnswerInput{
				{FieldID: fieldID, Type: "unsupported", Value: json.RawMessage(`"x"`)},
			},
			Selections: []pricing.BriefAddOnSelection{},
		})
		prob := extractProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/answers/0/type", prob.Errors[0].Pointer)
	})

	t.Run("policy suggestion with foreign proposedUnitRule currency returns 422 currency_mismatch", func(t *testing.T) {
		foreignSugg := life.BeforeConfirmation.PolicySuggestions[0]
		foreignSugg.ProposedUnitRule = &pricing.UnitRule{
			Kind:       pricing.UnitRuleKindFixed,
			UnitAmount: &pricing.Money{Currency: "USD", Amount: 20},
		}
		_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request:                life.BeforeConfirmation.Request,
			PolicySuggestions:      []pricing.PolicyChargeSuggestion{foreignSugg},
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeCurrencyMismatch)
	})

	t.Run("citation validation rejects out-of-range FileRegion, inverted box, cross-variant fields, and invalid JSON pointer", func(t *testing.T) {
		rev1 := int64(1)
		fileID := uuid.MustParse("20000000-0000-4000-8000-000000000399")
		condID := uuid.MustParse("76000000-0000-4000-8000-000000000399")
		f := func(v float64) *float64 { return &v }
		blockID := uuid.MustParse("77000000-0000-4000-8000-000000000399")

		badCitations := []struct {
			name     string
			citation pricing.Citation
		}{
			{
				name: "FileRegion out of range > 1",
				citation: pricing.Citation{
					Source:  pricing.CitationSource{Kind: "File", ID: fileID, Revision: &rev1},
					Locator: pricing.CitationLocator{Kind: "FileRegion", Left: f(0.1), Top: f(0.1), Right: f(1.2), Bottom: f(0.5)},
				},
			},
			{
				name: "FileRegion inverted upper-left >= lower-right",
				citation: pricing.Citation{
					Source:  pricing.CitationSource{Kind: "File", ID: fileID, Revision: &rev1},
					Locator: pricing.CitationLocator{Kind: "FileRegion", Left: f(0.6), Top: f(0.2), Right: f(0.5), Bottom: f(0.8)},
				},
			},
			{
				name: "Field locator with extra BlockID",
				citation: pricing.Citation{
					Source:  pricing.CitationSource{Kind: "Brief", ID: fileID, Revision: &rev1},
					Locator: pricing.CitationLocator{Kind: "Field", Pointer: "/description", BlockID: &blockID},
				},
			},
			{
				name: "Field locator with invalid RFC 6901 escape",
				citation: pricing.Citation{
					Source:  pricing.CitationSource{Kind: "Brief", ID: fileID, Revision: &rev1},
					Locator: pricing.CitationLocator{Kind: "Field", Pointer: "/foo~2bar"},
				},
			},
		}

		for _, tc := range badCitations {
			t.Run(tc.name, func(t *testing.T) {
				_, err := pricing.CalculateAuthorizedQuote(rev3, pricing.AuthorizedQuoteInput{
					CalculationID:          life.BeforeConfirmation.CalculationID,
					CommissionID:           fx.IDs.CommissionID,
					BoundServiceRevision:   3,
					CurrentCatalogRevision: 3,
					Request:                life.BeforeConfirmation.Request,
					UndocumentedConditions: []pricing.UndocumentedPricingCondition{{
						ConditionID: condID,
						Summary:     "Invalid citation probe",
						Citations:   []pricing.Citation{tc.citation},
					}},
				})
				assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
			})
		}
	})

	t.Run("worker quote preserves pending suggestions and undocumented conditions without charging and rejects confirmed suggestions", func(t *testing.T) {
		workerRes, err := pricing.CalculateWorkerQuote(rev3, pricing.WorkerQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.WorkerQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.BeforeConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
			},
			PolicySuggestions:      life.BeforeConfirmation.PolicySuggestions,
			UndocumentedConditions: fx.IntendedUseAndUndocumentedCondition.UndocumentedConditions,
		})
		require.NoError(t, err)
		assert.Equal(t, int64(500000), workerRes.TotalAmount.Amount)
		assert.Equal(t, int64(0), workerRes.CustomItemsSubtotal.Amount)
		assert.Empty(t, workerRes.CustomItems)
		require.Len(t, workerRes.PolicySuggestions, 1)
		assert.Equal(t, pricing.SuggestionStatusPendingConfirmation, workerRes.PolicySuggestions[0].Status)
		assert.False(t, workerRes.PolicySuggestions[0].IncludedInTotal)
		assert.Equal(t, fx.IntendedUseAndUndocumentedCondition.UndocumentedConditions, workerRes.UndocumentedConditions)

		// Worker cannot confirm custom items, so a confirmed suggestion must fail reconciliation.
		_, err = pricing.CalculateWorkerQuote(rev3, pricing.WorkerQuoteInput{
			CalculationID:          life.AfterConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   3,
			CurrentCatalogRevision: 3,
			Request: pricing.WorkerQuoteRequest{
				ServiceID:       rev3.ServiceID,
				ServiceRevision: 3,
				Answers:         life.AfterConfirmation.Request.Answers,
				Selections:      []pricing.BriefAddOnSelection{},
			},
			PolicySuggestions: life.AfterConfirmation.PolicySuggestions,
		})
		assertProblemError(t, err, http.StatusUnprocessableEntity, pricing.CodeInvalidAddOnSelection)
	})

	t.Run("nil required arrays return 400 invalid_request with field pointers while explicitly empty arrays succeed", func(t *testing.T) {
		roundingBasis := fx.Catalog["roundingServiceRev1"]

		// PublicEstimateRequest: nil answers -> /answers; nil selections -> /selections; explicit [] -> 200.
		_, err := pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
			ServiceRevision: 1,
			Answers:         nil,
			Selections:      []pricing.BriefAddOnSelection{},
		})
		prob := extractProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/answers", prob.Errors[0].Pointer)

		_, err = pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
			ServiceRevision: 1,
			Answers:         []pricing.BriefAnswerInput{},
			Selections:      nil,
		})
		prob = extractProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/selections", prob.Errors[0].Pointer)

		pubOK, err := pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
			ServiceRevision: 1,
			Answers:         []pricing.BriefAnswerInput{},
			Selections:      []pricing.BriefAddOnSelection{},
		})
		require.NoError(t, err)
		assert.Equal(t, int64(50005), pubOK.TotalAmount.Amount)

		// AuthorizedQuoteRequest: nil customItems -> /customItems; explicit [] -> 200.
		_, err = pricing.CalculateAuthorizedQuote(roundingBasis, pricing.AuthorizedQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   1,
			CurrentCatalogRevision: 1,
			Request: pricing.AuthorizedQuoteRequest{
				ServiceID:       roundingBasis.ServiceID,
				ServiceRevision: 1,
				Answers:         []pricing.BriefAnswerInput{},
				Selections:      []pricing.BriefAddOnSelection{},
				CustomItems:     nil,
			},
		})
		prob = extractProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/customItems", prob.Errors[0].Pointer)

		// WorkerQuoteRequest: nil selections -> /selections; explicit [] -> 200.
		_, err = pricing.CalculateWorkerQuote(roundingBasis, pricing.WorkerQuoteInput{
			CalculationID:          life.BeforeConfirmation.CalculationID,
			CommissionID:           fx.IDs.CommissionID,
			BoundServiceRevision:   1,
			CurrentCatalogRevision: 1,
			Request: pricing.WorkerQuoteRequest{
				ServiceID:       roundingBasis.ServiceID,
				ServiceRevision: 1,
				Answers:         []pricing.BriefAnswerInput{},
				Selections:      nil,
			},
		})
		prob = extractProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		require.Len(t, prob.Errors, 1)
		assert.Equal(t, "/selections", prob.Errors[0].Pointer)
	})

	t.Run("lossless numeric duplicate detection preserves high-precision integers and merges equivalent representations", func(t *testing.T) {
		roundingBasis := fx.Catalog["roundingServiceRev1"]
		numFieldID := uuid.MustParse("72000000-0000-4000-8000-000000000399")

		// Distinct integers beyond float64 precision (2^53 and 2^53 + 1) must NOT collide.
		res, err := pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
			ServiceRevision: 1,
			Answers: []pricing.BriefAnswerInput{
				{FieldID: numFieldID, Type: "number", Value: json.RawMessage(`9007199254740992`)},
				{FieldID: numFieldID, Type: "number", Value: json.RawMessage(`9007199254740993`)},
			},
			Selections: []pricing.BriefAddOnSelection{},
		})
		require.NoError(t, err)
		assert.Equal(t, int64(50005), res.TotalAmount.Amount)

		nines := strings.Repeat("9", 800_000)
		_, err = pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
			ServiceRevision: 1,
			Answers: []pricing.BriefAnswerInput{
				{FieldID: numFieldID, Type: "number", Value: json.RawMessage("1e" + nines)},
				{FieldID: numFieldID, Type: "number", Value: json.RawMessage("1e" + nines[:len(nines)-1] + "8")},
			},
			Selections: []pricing.BriefAddOnSelection{},
		})
		require.NoError(t, err)

		// Mathematically equivalent JSON number representations must still collide as duplicates.
		power := "1" + strings.Repeat("0", len(nines))
		equivalentPairs := [][2]string{
			{"10e" + nines, "1e" + power},
			{"0.1e-" + nines, "1e-" + power},
			{"10e-" + power, "1e-" + nines},
			{"0.1e+" + power, "1e" + nines},
			{"1000000000000e1", "1e13"},
			{"1000000000000e-0001", "1e11"},
			{"100e-0001", "1e1"},
			{"0.001e+02", "1e-1"},
			{`1.0`, `1e0`},
			{`10e-1`, `1`},
			{`-0`, `0.00`},
			{`-1.50`, `-15e-1`},
		}
		for _, pair := range equivalentPairs {
			_, err := pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
				ServiceRevision: 1,
				Answers: []pricing.BriefAnswerInput{
					{FieldID: numFieldID, Type: "number", Value: json.RawMessage(pair[0])},
					{FieldID: numFieldID, Type: "number", Value: json.RawMessage(pair[1])},
				},
				Selections: []pricing.BriefAddOnSelection{},
			})
			assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		}

		// Invalid JSON number syntax must fail with 400 invalid_request.
		for _, invalid := range []string{`01`, `+1`, `1.`, `"1"`, `NaN`} {
			_, err := pricing.CalculatePublicEstimate(roundingBasis, 1, pricing.PublicEstimateRequest{
				ServiceRevision: 1,
				Answers: []pricing.BriefAnswerInput{
					{FieldID: numFieldID, Type: "number", Value: json.RawMessage(invalid)},
				},
				Selections: []pricing.BriefAddOnSelection{},
			})
			assertProblemError(t, err, http.StatusBadRequest, pricing.CodeInvalidRequest)
		}
	})
}
