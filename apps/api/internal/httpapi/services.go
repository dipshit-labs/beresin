package httpapi

import (
	"log/slog"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/dipshit-labs/beresin/apps/api/internal/catalog"
)

type feeInput struct {
	Type        OptionalField[string] `json:"type"`
	Amount      OptionalField[int64]  `json:"amount"`
	BasisPoints OptionalField[int]    `json:"basisPoints"`
}

type policySelectionInput struct {
	Source OptionalField[string]             `json:"source"`
	Policy OptionalField[servicePolicyInput] `json:"policy"`
}

type addOnInput struct {
	Key   OptionalField[string] `json:"key"`
	Label OptionalField[string] `json:"label"`
	Price OptionalField[int64]  `json:"price"`
}

type briefQuestionInput struct {
	Key      OptionalField[string]   `json:"key"`
	Prompt   OptionalField[string]   `json:"prompt"`
	Type     OptionalField[string]   `json:"type"`
	Required OptionalField[bool]     `json:"required"`
	Options  OptionalField[[]string] `json:"options"`
}

type serviceCreateRequest struct {
	Slug                    OptionalField[string]               `json:"slug"`
	Title                   OptionalField[string]               `json:"title"`
	Description             OptionalField[string]               `json:"description"`
	IntakeOpen              OptionalField[bool]                 `json:"intakeOpen"`
	BasePrice               OptionalField[int64]                `json:"basePrice"`
	EstimatedTurnaroundDays OptionalField[int]                  `json:"estimatedTurnaroundDays"`
	AddOns                  OptionalField[[]addOnInput]         `json:"addOns"`
	CommercialUsageFee      OptionalField[feeInput]             `json:"commercialUsageFee"`
	RushFee                 OptionalField[feeInput]             `json:"rushFee"`
	PolicySelection         OptionalField[policySelectionInput] `json:"policySelection"`
	DefaultMilestoneLabels  OptionalField[[]string]             `json:"defaultMilestoneLabels"`
	BriefQuestions          OptionalField[[]briefQuestionInput] `json:"briefQuestions"`
}

type servicePatchRequest struct {
	Slug                    OptionalField[string]               `json:"slug"`
	Title                   OptionalField[string]               `json:"title"`
	Description             OptionalField[string]               `json:"description"`
	IntakeOpen              OptionalField[bool]                 `json:"intakeOpen"`
	BasePrice               OptionalField[int64]                `json:"basePrice"`
	EstimatedTurnaroundDays OptionalField[int]                  `json:"estimatedTurnaroundDays"`
	AddOns                  OptionalField[[]addOnInput]         `json:"addOns"`
	CommercialUsageFee      OptionalField[feeInput]             `json:"commercialUsageFee"`
	RushFee                 OptionalField[feeInput]             `json:"rushFee"`
	PolicySelection         OptionalField[policySelectionInput] `json:"policySelection"`
	DefaultMilestoneLabels  OptionalField[[]string]             `json:"defaultMilestoneLabels"`
	BriefQuestions          OptionalField[[]briefQuestionInput] `json:"briefQuestions"`
	SampleFileIDs           OptionalField[[]string]             `json:"sampleFileIds"`
}

type serviceSampleUploadRequest struct {
	FileName    OptionalField[string] `json:"fileName"`
	ContentType OptionalField[string] `json:"contentType"`
	SizeBytes   OptionalField[int64]  `json:"sizeBytes"`
}

type serviceListResponse struct {
	Services []catalog.Service `json:"services"`
}

func (h *catalogHandlers) handleListServices(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	services, err := h.catalog.ListServices(r.Context(), identity.WorkspaceID)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, serviceListResponse{Services: services})
}

func (h *catalogHandlers) handleCreateService(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	var req serviceCreateRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching ServiceCreate.")
		return
	}

	if !requireField(w, h.logger, req.Slug, "/slug") ||
		!requireField(w, h.logger, req.Title, "/title") ||
		!requireField(w, h.logger, req.Description, "/description") ||
		!requireField(w, h.logger, req.IntakeOpen, "/intakeOpen") ||
		!requireField(w, h.logger, req.BasePrice, "/basePrice") ||
		!requireField(w, h.logger, req.EstimatedTurnaroundDays, "/estimatedTurnaroundDays") ||
		!requireField(w, h.logger, req.CommercialUsageFee, "/commercialUsageFee") ||
		!requireField(w, h.logger, req.PolicySelection, "/policySelection") {
		return
	}

	commFee, ok := parseFeeInput(w, h.logger, req.CommercialUsageFee.Value, "/commercialUsageFee")
	if !ok {
		return
	}

	var rushFee *catalog.Fee
	if req.RushFee.Present && !req.RushFee.Null {
		parsed, ok := parseFeeInput(w, h.logger, req.RushFee.Value, "/rushFee")
		if !ok {
			return
		}
		rushFee = &parsed
	}

	policySel, ok := parsePolicySelectionInput(w, h.logger, req.PolicySelection.Value, "/policySelection")
	if !ok {
		return
	}

	var addOns []catalog.AddOn
	if req.AddOns.Present {
		if req.AddOns.Null {
			writeNullFieldError(w, h.logger, "/addOns")
			return
		}
		addOns, ok = parseAddOnsInput(w, h.logger, req.AddOns.Value)
		if !ok {
			return
		}
	}

	var milestones []string
	if req.DefaultMilestoneLabels.Present {
		if req.DefaultMilestoneLabels.Null {
			writeNullFieldError(w, h.logger, "/defaultMilestoneLabels")
			return
		}
		milestones = req.DefaultMilestoneLabels.Value
	}

	var questions []catalog.BriefQuestion
	if req.BriefQuestions.Present {
		if req.BriefQuestions.Null {
			writeNullFieldError(w, h.logger, "/briefQuestions")
			return
		}
		questions, ok = parseBriefQuestionsInput(w, h.logger, req.BriefQuestions.Value)
		if !ok {
			return
		}
	}

	created, err := h.catalog.CreateService(r.Context(), identity.WorkspaceID, catalog.ServiceCreate{
		Slug:                    req.Slug.Value,
		Title:                   req.Title.Value,
		Description:             req.Description.Value,
		IntakeOpen:              req.IntakeOpen.Value,
		BasePrice:               req.BasePrice.Value,
		EstimatedTurnaroundDays: req.EstimatedTurnaroundDays.Value,
		AddOns:                  addOns,
		CommercialUsageFee:      commFee,
		RushFee:                 rushFee,
		PolicySelection:         policySel,
		DefaultMilestoneLabels:  milestones,
		BriefQuestions:          questions,
	})
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusCreated, created)
}

func (h *catalogHandlers) handleGetService(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	serviceID, ok := parseUUIDParam(w, h.logger, r, "serviceId")
	if !ok {
		return
	}

	svc, err := h.catalog.GetService(r.Context(), identity.WorkspaceID, serviceID)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, svc)
}

func (h *catalogHandlers) handleUpdateService(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	serviceID, ok := parseUUIDParam(w, h.logger, r, "serviceId")
	if !ok {
		return
	}

	var req servicePatchRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching ServicePatch.")
		return
	}

	hasAnyField := req.Slug.Present ||
		req.Title.Present ||
		req.Description.Present ||
		req.IntakeOpen.Present ||
		req.BasePrice.Present ||
		req.EstimatedTurnaroundDays.Present ||
		req.AddOns.Present ||
		req.CommercialUsageFee.Present ||
		req.RushFee.Present ||
		req.PolicySelection.Present ||
		req.DefaultMilestoneLabels.Present ||
		req.BriefQuestions.Present ||
		req.SampleFileIDs.Present
	if !hasAnyField {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "ServicePatch must include at least one property.")
		return
	}

	var patch catalog.ServicePatch
	if !assignOptional(w, h.logger, req.Slug, "/slug", &patch.Slug) ||
		!assignOptional(w, h.logger, req.Title, "/title", &patch.Title) ||
		!assignOptional(w, h.logger, req.Description, "/description", &patch.Description) ||
		!assignOptional(w, h.logger, req.IntakeOpen, "/intakeOpen", &patch.IntakeOpen) ||
		!assignOptional(w, h.logger, req.BasePrice, "/basePrice", &patch.BasePrice) ||
		!assignOptional(w, h.logger, req.EstimatedTurnaroundDays, "/estimatedTurnaroundDays", &patch.EstimatedTurnaroundDays) ||
		!assignOptional(w, h.logger, req.DefaultMilestoneLabels, "/defaultMilestoneLabels", &patch.DefaultMilestoneLabels) {
		return
	}
	if req.AddOns.Present {
		if req.AddOns.Null {
			writeNullFieldError(w, h.logger, "/addOns")
			return
		}
		parsed, ok := parseAddOnsInput(w, h.logger, req.AddOns.Value)
		if !ok {
			return
		}
		patch.AddOns = &parsed
	}
	if req.CommercialUsageFee.Present {
		if req.CommercialUsageFee.Null {
			writeNullFieldError(w, h.logger, "/commercialUsageFee")
			return
		}
		parsed, ok := parseFeeInput(w, h.logger, req.CommercialUsageFee.Value, "/commercialUsageFee")
		if !ok {
			return
		}
		patch.CommercialUsageFee = &parsed
	}
	if req.RushFee.Present {
		patch.RushFeeSet = true
		if !req.RushFee.Null {
			parsed, ok := parseFeeInput(w, h.logger, req.RushFee.Value, "/rushFee")
			if !ok {
				return
			}
			patch.RushFee = &parsed
		}
	}
	if req.PolicySelection.Present {
		if req.PolicySelection.Null {
			writeNullFieldError(w, h.logger, "/policySelection")
			return
		}
		parsed, ok := parsePolicySelectionInput(w, h.logger, req.PolicySelection.Value, "/policySelection")
		if !ok {
			return
		}
		patch.PolicySelection = &parsed
	}
	if req.BriefQuestions.Present {
		if req.BriefQuestions.Null {
			writeNullFieldError(w, h.logger, "/briefQuestions")
			return
		}
		parsed, ok := parseBriefQuestionsInput(w, h.logger, req.BriefQuestions.Value)
		if !ok {
			return
		}
		patch.BriefQuestions = &parsed
	}
	if req.SampleFileIDs.Present {
		if req.SampleFileIDs.Null {
			writeNullFieldError(w, h.logger, "/sampleFileIds")
			return
		}
		ids := make([]uuid.UUID, 0, len(req.SampleFileIDs.Value))
		for i, rawID := range req.SampleFileIDs.Value {
			parsedID, err := uuid.Parse(rawID)
			if err != nil {
				writeProblem(w, h.logger, http.StatusUnprocessableEntity, "invalid_sample_file_id", "Unprocessable Entity", "Invalid sample file UUID.", FieldError{
					Pointer: "/sampleFileIds/" + strconv.Itoa(i),
					Message: "must be a valid UUID",
				})
				return
			}
			ids = append(ids, parsedID)
		}
		patch.SampleFileIDs = &ids
	}

	updated, err := h.catalog.UpdateService(r.Context(), identity.WorkspaceID, serviceID, patch)
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusOK, updated)
}

func (h *catalogHandlers) handleCreateServiceSampleUpload(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	serviceID, ok := parseUUIDParam(w, h.logger, r, "serviceId")
	if !ok {
		return
	}

	var req serviceSampleUploadRequest
	if err := decodeStrictJSON(w, r, &req); err != nil {
		writeProblem(w, h.logger, http.StatusBadRequest, "bad_request", "Bad Request", "Request body must be valid JSON matching ServiceSampleUpload.")
		return
	}

	if !requireField(w, h.logger, req.FileName, "/fileName") ||
		!requireField(w, h.logger, req.ContentType, "/contentType") ||
		!requireField(w, h.logger, req.SizeBytes, "/sizeBytes") {
		return
	}

	upload, err := h.catalog.ReserveServiceSampleUpload(r.Context(), identity.WorkspaceID, serviceID, catalog.SampleUploadRequest{
		FileName:    req.FileName.Value,
		ContentType: req.ContentType.Value,
		SizeBytes:   req.SizeBytes.Value,
	})
	if err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	writeJSONResponse(w, h.logger, http.StatusCreated, upload)
}

func (h *catalogHandlers) handleArchiveService(w http.ResponseWriter, r *http.Request) {
	identity, ok := designerFromRequest(w, r, h.logger)
	if !ok {
		return
	}

	serviceID, ok := parseUUIDParam(w, h.logger, r, "serviceId")
	if !ok {
		return
	}

	if err := h.catalog.ArchiveService(r.Context(), identity.WorkspaceID, serviceID); err != nil {
		h.writeCatalogError(w, r, err)
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func parseUUIDParam(w http.ResponseWriter, logger *slog.Logger, r *http.Request, name string) (uuid.UUID, bool) {
	raw := chi.URLParam(r, name)
	id, err := uuid.Parse(raw)
	if err != nil {
		writeProblem(w, logger, http.StatusBadRequest, "invalid_parameter", "Bad Request", "Path parameter "+name+" must be a valid UUID.")
		return uuid.Nil, false
	}
	return id, true
}

func parseFeeInput(w http.ResponseWriter, logger *slog.Logger, in feeInput, basePointer string) (catalog.Fee, bool) {
	if !in.Type.Present || in.Type.Null {
		writeProblem(w, logger, http.StatusUnprocessableEntity, "invalid_fee", "Unprocessable Entity", "Fee type is required.", FieldError{
			Pointer: basePointer + "/type",
			Message: "is required",
		})
		return catalog.Fee{}, false
	}
	var amount *int64
	if !assignOptional(w, logger, in.Amount, basePointer+"/amount", &amount) {
		return catalog.Fee{}, false
	}
	var bps *int
	if !assignOptional(w, logger, in.BasisPoints, basePointer+"/basisPoints", &bps) {
		return catalog.Fee{}, false
	}
	return catalog.Fee{
		Type:        in.Type.Value,
		Amount:      amount,
		BasisPoints: bps,
	}, true
}

func parsePolicySelectionInput(w http.ResponseWriter, logger *slog.Logger, in policySelectionInput, basePointer string) (catalog.PolicySelection, bool) {
	if !in.Source.Present || in.Source.Null {
		writeProblem(w, logger, http.StatusUnprocessableEntity, "invalid_policy_selection", "Unprocessable Entity", "Policy source is required.", FieldError{
			Pointer: basePointer + "/source",
			Message: "is required",
		})
		return catalog.PolicySelection{}, false
	}
	if in.Source.Value == "workspaceDefault" {
		if in.Policy.Present {
			writeProblem(w, logger, http.StatusUnprocessableEntity, "invalid_policy_selection", "Unprocessable Entity", "workspaceDefault must not include a policy object.", FieldError{
				Pointer: basePointer + "/policy",
				Message: "must be omitted when source is workspaceDefault",
			})
			return catalog.PolicySelection{}, false
		}
		return catalog.PolicySelection{Source: "workspaceDefault"}, true
	}
	var policy *catalog.ServicePolicy
	if in.Policy.Present {
		if in.Policy.Null {
			writeNullFieldError(w, logger, basePointer+"/policy")
			return catalog.PolicySelection{}, false
		}
		parsed, ok := parseServicePolicyInput(w, logger, in.Policy.Value, basePointer+"/policy")
		if !ok {
			return catalog.PolicySelection{}, false
		}
		policy = &parsed
	}
	return catalog.PolicySelection{
		Source: in.Source.Value,
		Policy: policy,
	}, true
}

func parseAddOnsInput(w http.ResponseWriter, logger *slog.Logger, items []addOnInput) ([]catalog.AddOn, bool) {
	out := make([]catalog.AddOn, 0, len(items))
	for i, item := range items {
		ptr := "/addOns/" + strconv.Itoa(i)
		if !requireField(w, logger, item.Key, ptr+"/key") ||
			!requireField(w, logger, item.Label, ptr+"/label") ||
			!requireField(w, logger, item.Price, ptr+"/price") {
			return nil, false
		}
		out = append(out, catalog.AddOn{
			Key:   item.Key.Value,
			Label: item.Label.Value,
			Price: item.Price.Value,
		})
	}
	return out, true
}

func parseBriefQuestionsInput(w http.ResponseWriter, logger *slog.Logger, items []briefQuestionInput) ([]catalog.BriefQuestion, bool) {
	out := make([]catalog.BriefQuestion, 0, len(items))
	for i, item := range items {
		ptr := "/briefQuestions/" + strconv.Itoa(i)
		if !requireField(w, logger, item.Key, ptr+"/key") ||
			!requireField(w, logger, item.Prompt, ptr+"/prompt") ||
			!requireField(w, logger, item.Type, ptr+"/type") ||
			!requireField(w, logger, item.Required, ptr+"/required") {
			return nil, false
		}
		var opts []string
		if item.Options.Present {
			if item.Options.Null {
				writeNullFieldError(w, logger, ptr+"/options")
				return nil, false
			}
			opts = item.Options.Value
			if opts == nil {
				opts = []string{}
			}
		}
		out = append(out, catalog.BriefQuestion{
			Key:      item.Key.Value,
			Prompt:   item.Prompt.Value,
			Type:     item.Type.Value,
			Required: item.Required.Value,
			Options:  opts,
		})
	}
	return out, true
}
