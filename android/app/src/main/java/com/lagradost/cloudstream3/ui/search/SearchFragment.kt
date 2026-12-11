package com.lagradost.cloudstream3.ui.search

import android.app.Activity
import android.content.Intent
import android.content.DialogInterface
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.AbsListView
import android.widget.ArrayAdapter
import android.widget.ImageView
import android.widget.ListView
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.widget.SearchView
import androidx.core.view.isVisible
import androidx.fragment.app.activityViewModels
import androidx.preference.PreferenceManager
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.doOnLayout
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.lagradost.cloudstream3.APIHolder.getApiFromNameNull
import com.lagradost.cloudstream3.AllLanguagesName
import com.lagradost.cloudstream3.AnimeSearchResponse
import com.lagradost.cloudstream3.CloudStreamApp.Companion.removeKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.removeKeys
import com.lagradost.cloudstream3.CommonActivity.showToast
import com.lagradost.cloudstream3.HomePageList
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.MainActivity.Companion.afterPluginsLoadedEvent
import com.lagradost.cloudstream3.R
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.databinding.FragmentSearchBinding
import com.lagradost.cloudstream3.databinding.HomeSelectMainpageBinding
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.cloudstream3.mvvm.observe
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.ui.BaseAdapter
import com.lagradost.cloudstream3.ui.BaseFragment
import com.lagradost.cloudstream3.ui.home.HomeFragment
import com.lagradost.cloudstream3.ui.home.HomeFragment.Companion.bindChips
import com.lagradost.cloudstream3.ui.home.HomeFragment.Companion.currentSpan
import com.lagradost.cloudstream3.ui.home.HomeFragment.Companion.loadHomepageList
import com.lagradost.cloudstream3.ui.home.HomeViewModel
import com.lagradost.cloudstream3.ui.home.ParentItemAdapter
import com.lagradost.cloudstream3.ui.result.FOCUS_SELF
import com.lagradost.cloudstream3.ui.result.setLinearListLayout
import com.lagradost.cloudstream3.ui.setRecycledViewPool
import com.lagradost.cloudstream3.ui.settings.Globals.EMULATOR
import com.lagradost.cloudstream3.ui.settings.Globals.PHONE
import com.lagradost.cloudstream3.ui.settings.Globals.TV
import com.lagradost.cloudstream3.ui.settings.Globals.isLandscape
import com.lagradost.cloudstream3.ui.settings.Globals.isLayout
import com.lagradost.cloudstream3.utils.AppContextUtils.filterProviderByPreferredMedia
import com.lagradost.cloudstream3.utils.AppContextUtils.filterSearchResultByFilmQuality
import com.lagradost.cloudstream3.utils.AppContextUtils.getApiProviderLangSettings
import com.lagradost.cloudstream3.utils.AppContextUtils.getApiSettings
import com.lagradost.cloudstream3.utils.AppContextUtils.ownHide
import com.lagradost.cloudstream3.utils.AppContextUtils.ownShow
import com.lagradost.cloudstream3.utils.AppContextUtils.setDefaultFocus
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe
import com.lagradost.cloudstream3.utils.Coroutines.main
import com.lagradost.cloudstream3.utils.BanglishTransliterator
import android.widget.LinearLayout
import androidx.core.view.isGone
import androidx.core.content.ContextCompat
import com.lagradost.cloudstream3.utils.DataStoreHelper
import com.lagradost.cloudstream3.utils.DataStoreHelper.currentAccount
import com.lagradost.cloudstream3.utils.SubtitleHelper
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper.attachBackPressedCallback
import com.lagradost.cloudstream3.utils.BackPressedCallbackHelper.detachBackPressedCallback
import com.lagradost.cloudstream3.utils.UIHelper.dismissSafe
import com.lagradost.cloudstream3.utils.UIHelper.fixSystemBarsPadding
import com.lagradost.cloudstream3.utils.UIHelper.getSpanCount
import com.lagradost.cloudstream3.utils.UIHelper.hideKeyboard
import java.util.Locale
import java.util.concurrent.locks.ReentrantLock

class SearchFragment : BaseFragment<FragmentSearchBinding>(
    BaseFragment.BindingCreator.Bind(FragmentSearchBinding::bind)
) {
    companion object {
        fun List<SearchResponse>.filterSearchResponse(): List<SearchResponse> {
            return this.filter { response ->
                if (response is AnimeSearchResponse) {
                    val status = response.dubStatus
                    (status.isNullOrEmpty()) || (status.any {
                        APIRepository.dubStatusActive.contains(it)
                    })
                } else {
                    true
                }
            }
        }

        const val SEARCH_QUERY = "search_query"

        fun newInstance(query: String): Bundle {
            return Bundle().apply {
                if (query.isNotBlank()) putString(SEARCH_QUERY, query)
            }
        }
    }

    private val searchViewModel: SearchViewModel by activityViewModels()
    private var bottomSheetDialog: BottomSheetDialog? = null

    private val speechRecognizerLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (result.resultCode == Activity.RESULT_OK) {
                val data: Intent? = result.data
                val matches = data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                if (!matches.isNullOrEmpty()) {
                    val recognizedText = matches[0]
                    binding?.mainSearch?.setQuery(recognizedText, true)
                }
            }
        }

    override fun pickLayout(): Int? =
        if (isLayout(TV or EMULATOR)) R.layout.fragment_search_tv else R.layout.fragment_search

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View? {
        activity?.window?.setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE
        )
        bottomSheetDialog?.ownShow()
        return super.onCreateView(inflater, container, savedInstanceState)
    }

    private fun applyTypeAndYearFilters(list: List<SearchResponse>): List<SearchResponse> {
        if (selectedTypeFilters.isEmpty() && selectedYear == null) return list
        return list.filter { item ->
            val typeOk = selectedTypeFilters.isEmpty() || item.type in selectedTypeFilters
            val yearOk = selectedYear == null || SearchUnifier.yearOf(item) == selectedYear
            typeOk && yearOk
        }
    }

    private fun updateEmptyState(size: Int) {
        val binding = binding ?: return
        binding.searchMasterRecycler.alpha = 1f
        binding.searchAutofitResults.alpha = 1f
        val submitted = lastSubmittedQuery
        // Results (and the empty state) only belong on screen when the box still
        // holds the query that was submitted; typing ahead hides them again
        val hasQuery = submitted != null && binding.mainSearch.query?.toString() == submitted
        val showEmpty = hasQuery && size == 0
        val filtersActive = isFilterActive()
        binding.searchEmptyState.isVisible = showEmpty
        binding.searchShimmer.isGone = true
        binding.searchEmptyDescription.text = if (filtersActive && showEmpty) {
            getString(R.string.search_empty_filter_description)
        } else {
            getString(R.string.search_empty_description)
        }
        binding.searchEmptyClearFilters.isVisible = showEmpty && filtersActive
        if (showEmpty) {
            binding.searchMasterRecycler.isVisible = false
            binding.searchAutofitResults.isVisible = false
        } else if (hasQuery) {
            binding.searchMasterRecycler.isVisible = useMasterRowStored
            binding.searchAutofitResults.isVisible = !useMasterRowStored
        }
    }

    private fun isFilterActive(): Boolean =
        selectedTypeFilters.isNotEmpty() || selectedYear != null

    private fun reapplyFilters() {
        val binding = binding ?: return
        if (useMasterRowStored) {
            val filtered = applyTypeAndYearFilters(latestUnifiedResults)
            val newItems = if (filtered.isEmpty()) {
                emptyList()
            } else {
                listOf(
                    HomeViewModel.ExpandableHomepageList(
                        HomePageList(UNIFIED_ROW_NAME, filtered),
                        latestUnifiedCurrentPage,
                        unifiedHasNext
                    )
                )
            }
            masterAdapterRef?.submitList(newItems)
            if (providersFinished) updateEmptyState(filtered.size)
            maybeAutoLoadMore(filtered.size)
        } else {
            val filtered = applyTypeAndYearFilters(latestAutofitResults)
            (binding.searchAutofitResults.adapter as? SearchAdapter)?.submitList(filtered)
            if (providersFinished) updateEmptyState(filtered.size)
            maybeAutoLoadMore(filtered.size)
        }
    }

    /**
     * When filters hide almost everything, the screen cannot scroll far enough to
     * trigger "load more". Auto-pull the next page(s) so the filtered grid refills.
     * Capped per query so an endless filter can't hammer the providers.
     */
    private fun maybeAutoLoadMore(filteredSize: Int) {
        if (!isFilterActive() || filteredSize >= 6) return
        if (!providersFinished || !unifiedHasNext) return
        if (autoLoadCount >= 3 || autoLoadInFlight) return
        autoLoadInFlight = true
        ioSafe {
            try {
                searchViewModel.expandUnified()
                autoLoadCount += 1
            } finally {
                autoLoadInFlight = false
            }
        }
    }

    private fun addQueryChip(parent: LinearLayout, label: String, onClick: (String) -> Unit) {
        val ctx = parent.context
        val density = ctx.resources.displayMetrics.density
        val text = android.widget.TextView(ctx).apply {
            this.text = label
            textSize = 13f
            maxLines = 1
            isSingleLine = true
            ellipsize = android.text.TextUtils.TruncateAt.END
            maxWidth = (240 * density).toInt()
            setTextColor(ContextCompat.getColor(ctx, R.color.white))
            setBackgroundResource(R.drawable.hero_chip_bg)
            val padH = (12 * density).toInt()
            val padV = (6 * density).toInt()
            setPadding(padH, padV, padH, padV)
            setOnClickListener { onClick(label) }
        }
        val lp = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        )
        lp.marginEnd = (6 * density).toInt()
        parent.addView(text, lp)
    }

    private fun submitQueryChip(query: String) {
        binding?.mainSearch?.setQuery(query, true)
    }

    private fun refreshTrendingChipRow(trending: List<String>) {
        val binding = binding ?: return
        latestTrending = trending
        val container = binding.searchTrendingChips
        container.removeAllViews()
        for (name in trending.take(8)) addQueryChip(container, name) { submitQueryChip(it) }
        val show = trending.isNotEmpty() && binding.mainSearch.query.isNullOrBlank()
        binding.searchTrendingLabel.isVisible = show
        binding.searchTrendingScroll.isVisible = show
        binding.searchRecentRow.isVisible = show
    }

    private fun wireResultFilterChips(binding: FragmentSearchBinding) {
        fun onTypeChanged() {
            if (resettingFilters) return
            selectedTypeFilters.clear()
            if (binding.chipFilterMovies.isChecked) selectedTypeFilters += TvType.Movie
            if (binding.chipFilterSeries.isChecked) {
                // Series means "scripted long-form" — include K-dramas, cartoons and docs
                selectedTypeFilters += listOf(
                    TvType.TvSeries,
                    TvType.AsianDrama,
                    TvType.Cartoon,
                    TvType.Documentary,
                )
            }
            if (binding.chipFilterAnime.isChecked) {
                selectedTypeFilters += TvType.Anime
                selectedTypeFilters += TvType.OVA
                selectedTypeFilters += TvType.AnimeMovie
            }
            reapplyFilters()
        }
        binding.chipFilterMovies.setOnCheckedChangeListener { _, _ -> onTypeChanged() }
        binding.chipFilterSeries.setOnCheckedChangeListener { _, _ -> onTypeChanged() }
        binding.chipFilterAnime.setOnCheckedChangeListener { _, _ -> onTypeChanged() }
        binding.chipFilterYear.setOnClickListener { showYearPickerDialog() }
        binding.searchEmptyClearFilters.setOnClickListener { clearResultFilters() }
        binding.searchEmptyRetry.setOnClickListener {
            lastSubmittedQuery?.let { q -> search(q) }
        }
    }

    /** Clears chips/filters without re-submitting anything (used for a fresh search). */
    private fun clearResultFilters(reapply: Boolean = true) {
        resettingFilters = true
        selectedTypeFilters.clear()
        selectedYear = null
        binding?.apply {
            chipFilterMovies.isChecked = false
            chipFilterSeries.isChecked = false
            chipFilterAnime.isChecked = false
            chipFilterYear.text = getString(R.string.year)
        }
        resettingFilters = false
        if (reapply) reapplyFilters()
    }

    private fun showYearPickerDialog() {
        val years = (latestUnifiedResults + latestAutofitResults)
            .mapNotNull { SearchUnifier.yearOf(it) }
            .distinct()
            .sortedDescending()
            .take(20)
        if (years.isEmpty()) {
            showToast(R.string.no_years_toast)
            return
        }
        val items = arrayOf(getString(R.string.year_any)) + years.map { it.toString() }
        AlertDialog.Builder(requireContext())
            .setTitle(getString(R.string.year))
            .setItems(items) { _, which ->
                selectedYear = years.getOrNull(which - 1)
                binding?.chipFilterYear?.text = selectedYear?.toString() ?: getString(R.string.year)
                reapplyFilters()
            }
            .show()
    }

    override fun onDestroyView() {
        hideKeyboard()
        bottomSheetDialog?.ownHide()
        activity?.detachBackPressedCallback("SearchFragment")
        super.onDestroyView()
    }

    override fun onResume() {
        super.onResume()
        searchViewModel.clearSuggestions()
        afterPluginsLoadedEvent += ::reloadRepos
    }

    override fun onStop() {
        super.onStop()
        afterPluginsLoadedEvent -= ::reloadRepos
    }

    var selectedSearchTypes = mutableListOf<TvType>()
    var selectedApis = mutableSetOf<String>()

    private var unifiedHasNext: Boolean = false

    private var lastSubmittedQuery: String? = null
    private var providersFinished: Boolean = true
    private var resettingFilters: Boolean = false
    private var autoLoadCount: Int = 0
    private var autoLoadInFlight: Boolean = false
    private var useMasterRowStored: Boolean = false
    private val selectedTypeFilters = mutableSetOf<TvType>()
    private var selectedYear: Int? = null
    private var latestAutofitResults: List<SearchResponse> = emptyList()
    private var latestUnifiedResults: List<SearchResponse> = emptyList()
    private var latestUnifiedCurrentPage: Int = 0
    private var latestTrending: List<String> = emptyList()
    private var masterAdapterRef: ParentItemAdapter? = null
    private var trendingFetched: Boolean = false

    /**
     * Will filter all providers by preferred media and selectedSearchTypes.
     * If that results in no available providers then only filter
     * providers by preferred media
     **/
    fun search(query: String?) {
        if (query == null) return
        lastSubmittedQuery = query
        providersFinished = false
        autoLoadCount = 0
        autoLoadInFlight = false
        clearResultFilters(reapply = false)
        binding?.searchEmptyState?.isGone = true
        binding?.searchRecentRow?.isGone = true
        // The result-filters row only makes sense once there is something to filter
        binding?.searchResultFilters?.isVisible = query.isNotBlank()
        binding?.apply {
            searchMasterRecycler.alpha = 1f
            searchAutofitResults.alpha = 1f
        }
        searchViewModel.clearSuggestions()
        // don't resume state from prev search
        (binding?.searchMasterRecycler?.adapter as? BaseAdapter<*, *>)?.clearState()
        context?.let { ctx ->
            val default = enumValues<TvType>().sorted().filter { it != TvType.NSFW }
                .map { it.ordinal.toString() }.toSet()
            val preferredTypes = (PreferenceManager.getDefaultSharedPreferences(ctx)
                .getStringSet(this.getString(R.string.prefer_media_type_key), default)
                ?.ifEmpty { default } ?: default)
                .mapNotNull { it.toIntOrNull() ?: return@mapNotNull null }

            val settings = ctx.getApiSettings()

            val notFilteredBySelectedTypes = selectedApis.filter { name ->
                settings.contains(name)
            }.map { name ->
                name to getApiFromNameNull(name)?.supportedTypes
            }.filter { (_, types) ->
                types?.any { preferredTypes.contains(it.ordinal) } == true
            }

            searchViewModel.searchAndCancel(
                query = query,
                // Search every enabled provider that matches the user's preferred media.
                // The Movies / Series / Anime chips only FILTER the merged results; they
                // no longer decide which providers are asked, so "solo leveling" is found
                // even when the saved provider types were Movies + TV Series only.
                providersActive = notFilteredBySelectedTypes.map { it.first }.toSet()
            )
        }
    }

    // Null if defined as a variable
    // This needs to be run after view created

    private fun reloadRepos(success: Boolean = false) = main {
        searchViewModel.reloadRepos()
    }

    override fun fixLayout(view: View) {
        fixSystemBarsPadding(
            view,
            padBottom = isLandscape(),
            padLeft = isLayout(TV or EMULATOR)
        )

        // Fix grid
        currentSpan = view.context.getSpanCount()
        binding?.searchAutofitResults?.spanCount = currentSpan
        HomeFragment.configEvent.invoke()
    }

    override fun onBindingCreated(
        binding: FragmentSearchBinding,
        savedInstanceState: Bundle?
    ) {
        reloadRepos()
        binding.apply {
            val adapter =
                SearchAdapter(
                    searchAutofitResults,
                ) { callback ->
                    SearchHelper.handleSearchClickCallback(callback)
                }

            searchRoot.findViewById<TextView>(androidx.appcompat.R.id.search_src_text)?.tag =
                "tv_no_focus_tag"
            searchAutofitResults.setRecycledViewPool(SearchAdapter.sharedPool)
            searchAutofitResults.adapter = adapter
            searchAutofitResults.addOnScrollListener(object : RecyclerView.OnScrollListener() {
                override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                    super.onScrolled(recyclerView, dx, dy)
                    if (dy <= 0 || !unifiedHasNext) return
                    val grid = recyclerView.layoutManager as? GridLayoutManager ?: return
                    val lastVisible = grid.findLastVisibleItemPosition()
                    val count = recyclerView.adapter?.itemCount ?: 0
                    if (lastVisible != RecyclerView.NO_POSITION && count > 0 &&
                        lastVisible >= count - grid.spanCount * 2
                    ) {
                        ioSafe { searchViewModel.expandUnified() }
                    }
                }
            })
            searchLoadingBar.alpha = 0f
        }

        binding.voiceSearch.setOnClickListener { searchView ->
            searchView?.context?.let { ctx ->
                try {
                    if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
                        showToast(R.string.speech_recognition_unavailable)
                    } else {
                        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                            putExtra(
                                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                            )
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault())
                            putExtra(
                                RecognizerIntent.EXTRA_PROMPT,
                                ctx.getString(R.string.begin_speaking)
                            )
                        }
                        speechRecognizerLauncher.launch(intent)
                    }
                } catch (_: Throwable) {
                    // launch may throw
                    showToast(R.string.speech_recognition_unavailable)
                }
            }
        }

        val searchExitIcon =
            binding.mainSearch.findViewById<ImageView>(androidx.appcompat.R.id.search_close_btn)

        selectedApis = DataStoreHelper.searchPreferenceProviders.toMutableSet()

        binding.searchFilter.setOnClickListener { searchView ->
            searchView?.context?.let { ctx ->
                val validAPIs = ctx.filterProviderByPreferredMedia(hasHomePageIsRequired = false)
                var currentValidApis = listOf<MainAPI>()
                val currentSelectedApis = if (selectedApis.isEmpty()) validAPIs.map { it.name }
                    .toMutableSet() else selectedApis

                val builder =
                    BottomSheetDialog(ctx)

                builder.behavior.state = BottomSheetBehavior.STATE_EXPANDED

                val selectMainpageBinding: HomeSelectMainpageBinding =
                    HomeSelectMainpageBinding.inflate(
                        builder.layoutInflater,
                        null,
                        false
                    )
                builder.setContentView(selectMainpageBinding.root)
                builder.show()
                builder.let { dialog ->
                    val previousSelectedApis = selectedApis.toSet()
                    val previousSelectedSearchTypes = selectedSearchTypes.toSet()

                    val isMultiLang = ctx.getApiProviderLangSettings().let { set ->
                        set.size > 1 || set.contains(AllLanguagesName)
                    }

                    val cancelBtt = dialog.findViewById<MaterialButton>(R.id.cancel_btt)
                    val applyBtt = dialog.findViewById<MaterialButton>(R.id.apply_btt)

                    val listView = dialog.findViewById<ListView>(R.id.listview1)
                    val arrayAdapter = ArrayAdapter<String>(ctx, R.layout.sort_bottom_single_choice)
                    listView?.adapter = arrayAdapter
                    listView?.choiceMode = AbsListView.CHOICE_MODE_MULTIPLE

                    listView?.setOnItemClickListener { _, _, i, _ ->
                        if (currentValidApis.isNotEmpty()) {
                            val api = currentValidApis[i].name
                            if (currentSelectedApis.contains(api)) {
                                listView.setItemChecked(i, false)
                                currentSelectedApis -= api
                            } else {
                                listView.setItemChecked(i, true)
                                currentSelectedApis += api
                            }
                        }
                    }

                    fun updateList(types: List<TvType>) {
                        DataStoreHelper.searchPreferenceTags = types

                        arrayAdapter.clear()
                        currentValidApis = validAPIs.filter { api ->
                            api.supportedTypes.any {
                                types.contains(it)
                            }
                        }.sortedBy { it.name.lowercase() }

                        val names = currentValidApis.map {
                            if (isMultiLang) "${
                                SubtitleHelper.getFlagFromIso(
                                    it.lang
                                )?.plus(" ") ?: ""
                            }${it.name}" else it.name
                        }
                        for ((index, api) in currentValidApis.map { it.name }.withIndex()) {
                            listView?.setItemChecked(index, currentSelectedApis.contains(api))
                        }

                        //arrayAdapter.notifyDataSetChanged()
                        arrayAdapter.addAll(names)
                        arrayAdapter.notifyDataSetChanged()
                    }

                    bindChips(
                        selectMainpageBinding.tvtypesChipsScroll.tvtypesChips,
                        selectedSearchTypes,
                        validAPIs.flatMap { api -> api.supportedTypes }.distinct()
                    ) { list ->
                        updateList(list)

                        if (selectedSearchTypes.toSet() != list.toSet()) {
                            selectedSearchTypes.clear()
                            selectedSearchTypes.addAll(list)
                        }
                    }


                    cancelBtt?.setOnClickListener {
                        dialog.dismissSafe()
                    }

                    cancelBtt?.setOnClickListener {
                        dialog.dismissSafe()
                    }

                    applyBtt?.setOnClickListener {
                        //if (currentApiName != selectedApiName) {
                        //    currentApiName?.let(callback)
                        //}
                        dialog.dismissSafe()
                    }

                    dialog.setOnDismissListener {
                        DataStoreHelper.searchPreferenceProviders = currentSelectedApis.toList()
                        selectedApis = currentSelectedApis

                        // run search when dialog is close
                        if (previousSelectedApis != selectedApis.toSet() || previousSelectedSearchTypes != selectedSearchTypes.toSet()) {
                            search(binding.mainSearch.query.toString())
                        }
                    }
                    updateList(selectedSearchTypes.toList())
                }
            }
        }

        val settingsManager = context?.let { PreferenceManager.getDefaultSharedPreferences(it) }
        val isAdvancedSearch = settingsManager?.getBoolean("advanced_search", true) ?: true
        val useMasterRow = isAdvancedSearch && !isLayout(PHONE)
        useMasterRowStored = useMasterRow
        val isSearchSuggestionsEnabled = settingsManager?.getBoolean("search_suggestions_enabled", true) ?: true

        selectedSearchTypes = DataStoreHelper.searchPreferenceTags.toMutableList()

        if (!isLayout(PHONE)) {
            binding.searchFilter.isFocusable = true
            binding.searchFilter.isFocusableInTouchMode = true
        }

        // Hide suggestions when search view loses focus (phone only)
        if (isLayout(PHONE)) {
            binding.mainSearch.setOnQueryTextFocusChangeListener { _, hasFocus ->
                if (!hasFocus) {
                    searchViewModel.clearSuggestions()
                }
            }
        }


        binding.mainSearch.setOnQueryTextListener(object : SearchView.OnQueryTextListener {
            override fun onQueryTextSubmit(query: String): Boolean {
                search(query)
                searchViewModel.clearSuggestions()

                binding.mainSearch.let {
                    hideKeyboard(it)
                }

                return true
            }

            override fun onQueryTextChange(newText: String): Boolean {
                //searchViewModel.quickSearch(newText)
                val showHistory = newText.isBlank()
                binding.searchShimmer.isGone = true
                binding.searchEmptyState.isGone = true
                if (showHistory) {
                    lastSubmittedQuery = null
                    searchViewModel.clearSearch()
                    searchViewModel.updateHistory()
                    searchViewModel.clearSuggestions()
                } else {
                    // Fetch suggestions when user is typing (if enabled)
                    if (isSearchSuggestionsEnabled) {
                        searchViewModel.fetchSuggestions(newText)
                    }
                }
                val stale = newText.isNotBlank() && newText != lastSubmittedQuery
                binding.apply {
                    searchHistoryRecycler.isVisible = showHistory
                    if (stale) {
                        // Typing a *new* query: don't keep the previous results
                        // on screen (dimmed or not) — the suggestion overlay is
                        // the feedback while typing; results return on submit.
                        searchMasterRecycler.isVisible = false
                        searchAutofitResults.isVisible = false
                    } else {
                        searchMasterRecycler.isVisible = !showHistory && useMasterRow
                        searchAutofitResults.isVisible = !showHistory && !useMasterRow
                    }
                    // Only surface the result-filters row once the submitted query is
                    // on screen; typing ahead hides it again
                    searchResultFilters.isVisible =
                        !showHistory && !stale && !lastSubmittedQuery.isNullOrBlank()
                    searchMasterRecycler.alpha = 1f
                    searchAutofitResults.alpha = 1f
                    searchRecentRow.isVisible = showHistory && latestTrending.isNotEmpty()
                    // Hide suggestions when showing history or showing search results
                    searchSuggestionsRecycler.isVisible = !showHistory && isSearchSuggestionsEnabled
                }

                return true
            }
        })

        observe(searchViewModel.searchResponse) {
            when (it) {
                is Resource.Success -> {
                    var shownCount = 0
                    it.value.let { data ->
                        unifiedHasNext = data.hasNext
                        latestAutofitResults =
                            context?.filterSearchResultByFilmQuality(data.list) ?: data.list
                        val filtered = applyTypeAndYearFilters(latestAutofitResults)
                        (binding.searchAutofitResults.adapter as? SearchAdapter)?.submitList(filtered)
                        shownCount = if (useMasterRowStored) {
                            applyTypeAndYearFilters(latestUnifiedResults).size
                        } else {
                            filtered.size
                        }
                        if (useMasterRowStored) {
                            // unified grid drives its own update below
                        } else if (providersFinished) {
                            updateEmptyState(filtered.size)
                        }
                    }
                    // Keep the shimmer while nothing can be shown yet: a first provider that
                    // returns zero hits must not leave an empty, shimmer-less screen.
                    // The "zero results" empty state stays gated on [searchFinished] via updateEmptyState.
                    if (shownCount > 0 || providersFinished) binding.searchShimmer.isGone = true
                    val submitted = lastSubmittedQuery
                    if (shownCount > 0 && submitted != null &&
                        binding.mainSearch.query?.toString() == submitted
                    ) {
                        binding.searchMasterRecycler.isVisible = useMasterRowStored
                        binding.searchAutofitResults.isVisible = !useMasterRowStored
                    }
                }

                is Resource.Failure -> {
                    // Toast.makeText(activity, "Server error", Toast.LENGTH_LONG).show()
                    providersFinished = true
                    searchExitIcon?.alpha = 1f
                    binding.searchLoadingBar.alpha = 0f
                    binding.searchShimmer.isGone = true
                }

                is Resource.Loading -> {
                    providersFinished = false
                    searchExitIcon?.alpha = 0f
                    binding.searchLoadingBar.alpha = 0f
                    binding.apply {
                        searchShimmer.isVisible = true
                        searchHistoryRecycler.isVisible = false
                        searchMasterRecycler.isVisible = false
                        searchAutofitResults.isVisible = false
                        searchEmptyState.isVisible = false
                        searchRecentRow.isVisible = false
                        searchSuggestionsRecycler.isVisible = false
                    }
                }
            }
        }

        // Fires exactly once per search, after every provider call settled.
        // Only here is "zero results" allowed to look final to the user.
        observe(searchViewModel.searchFinished) {
            providersFinished = true
            searchExitIcon?.alpha = 1f
            binding.searchLoadingBar.alpha = 0f
            binding.searchShimmer.isGone = true
            val size = if (useMasterRowStored) {
                applyTypeAndYearFilters(latestUnifiedResults).size
            } else {
                applyTypeAndYearFilters(latestAutofitResults).size
            }
            updateEmptyState(size)
            maybeAutoLoadMore(size)
        }

        val listLock = ReentrantLock()
        // Every title appears only once, in the first (unified) results grid.
        // The per-repository grids have been replaced by this single merged row.
        observe(searchViewModel.unifiedSearch) { unified ->
            try {
                // https://stackoverflow.com/questions/6866238/concurrent-modification-exception-adding-to-an-arraylist
                listLock.lock()

                (binding.searchMasterRecycler.adapter as? ParentItemAdapter)?.apply {
                    latestUnifiedResults = context?.filterSearchResultByFilmQuality(unified.list)
                        ?: unified.list
                    latestUnifiedCurrentPage = unified.currentPage
                    val unifiedFiltered = applyTypeAndYearFilters(latestUnifiedResults)
                    if (providersFinished) {
                        updateEmptyState(unifiedFiltered.size)
                    } else if (unifiedFiltered.isNotEmpty() &&
                        lastSubmittedQuery != null &&
                        binding.mainSearch.query?.toString() == lastSubmittedQuery
                    ) {
                        // Success can arrive before this list; reveal it as soon as it has rows
                        binding.searchShimmer.isGone = true
                        binding.searchMasterRecycler.isVisible = useMasterRowStored
                    }

                    val newItems = if (unifiedFiltered.isEmpty()) {
                        emptyList()
                    } else {
                        listOf(
                            HomeViewModel.ExpandableHomepageList(
                                HomePageList(
                                    UNIFIED_ROW_NAME,
                                    unifiedFiltered
                                ),
                                unified.currentPage,
                                unified.hasNext
                            )
                        )
                    }

                    submitList(newItems)
                    maybeAutoLoadMore(unifiedFiltered.size)
                    //notifyDataSetChanged()
                }
            } catch (e: Exception) {
                logError(e)
            } finally {
                listLock.unlock()
            }
        }


        /*main_search.setOnQueryTextFocusChangeListener { _, b ->
            if (b) {
                // https://stackoverflow.com/questions/12022715/unable-to-show-keyboard-automatically-in-the-searchview
                showInputMethod(view.findFocus())
            }
        }*/
        //main_search.onActionViewExpanded()*/

        val masterAdapter =
            ParentItemAdapter(id = "masterAdapter".hashCode(), { callback ->
                SearchHelper.handleSearchClickCallback(callback)
            }, { item ->
                bottomSheetDialog = activity?.loadHomepageList(item, dismissCallback = {
                    bottomSheetDialog = null
                }, expandCallback = { name ->
                    if (name == UNIFIED_ROW_NAME) searchViewModel.expandUnified()
                    else searchViewModel.expandAndReturn(name)
                })
            }, expandCallback = { name ->
                ioSafe {
                    if (name == UNIFIED_ROW_NAME) searchViewModel.expandUnified()
                    else searchViewModel.expandAndReturn(name)
                }
            })

        masterAdapterRef = masterAdapter

        wireResultFilterChips(binding)

        val historyAdapter = SearchHistoryAdaptor { click ->
            val searchItem = click.item
            when (click.clickAction) {
                SEARCH_HISTORY_OPEN -> {
                    if (searchItem == null) return@SearchHistoryAdaptor
                    searchViewModel.clearSearch()
                    if (searchItem.type.isNotEmpty()) {
                        val types = searchItem.type.toMutableList()
                        DataStoreHelper.searchPreferenceTags = types
                        selectedSearchTypes.clear()
                        selectedSearchTypes.addAll(types)
                    }
                    binding.mainSearch.setQuery(searchItem.searchText, true)
                }

                SEARCH_HISTORY_REMOVE -> {
                    if (searchItem == null) return@SearchHistoryAdaptor
                    removeKey("$currentAccount/$SEARCH_HISTORY_KEY", searchItem.key)
                    searchViewModel.updateHistory()
                }

                SEARCH_HISTORY_CLEAR -> {
                    // Show confirmation dialog (from footer button)
                    activity?.let { ctx ->
                        val builder: AlertDialog.Builder = AlertDialog.Builder(ctx)
                        val dialogClickListener =
                            DialogInterface.OnClickListener { _, which ->
                                when (which) {
                                    DialogInterface.BUTTON_POSITIVE -> {
                                        removeKeys("$currentAccount/$SEARCH_HISTORY_KEY")
                                        searchViewModel.updateHistory()
                                    }

                                    DialogInterface.BUTTON_NEGATIVE -> {
                                    }
                                }
                            }

                        try {
                            builder.setTitle(R.string.clear_history).setMessage(
                                ctx.getString(R.string.delete_message).format(
                                    ctx.getString(R.string.history)
                                )
                            )
                                .setPositiveButton(R.string.sort_clear, dialogClickListener)
                                .setNegativeButton(R.string.cancel, dialogClickListener)
                                .show().setDefaultFocus()
                        } catch (e: Exception) {
                            logError(e)
                        }
                    }
                }

                else -> {
                    // wth are you doing???
                }
            }
        }

        val suggestionAdapter = SearchSuggestionAdapter { callback ->
            when (callback.clickAction) {
                SEARCH_SUGGESTION_CLICK -> {
                    // Search directly
                    binding.mainSearch.setQuery(BanglishTransliterator.unwrap(callback.suggestion), true)
                    searchViewModel.clearSuggestions()
                }
                SEARCH_SUGGESTION_FILL -> {
                    // Fill the search box without searching
                    binding.mainSearch.setQuery(BanglishTransliterator.unwrap(callback.suggestion), false)
                }
                SEARCH_SUGGESTION_CLEAR -> {
                    // Clear suggestions (from footer button)
                    searchViewModel.clearSuggestions()
                }
            }
        }

        binding.apply {
            searchHistoryRecycler.adapter = historyAdapter
            searchHistoryRecycler.setLinearListLayout(isHorizontal = false, nextRight = FOCUS_SELF)
            //searchHistoryRecycler.layoutManager = GridLayoutManager(context, 1)

            // Setup suggestions RecyclerView
            searchSuggestionsRecycler.adapter = suggestionAdapter
            searchSuggestionsRecycler.layoutManager = LinearLayoutManager(context)

            searchMasterRecycler.setRecycledViewPool(ParentItemAdapter.sharedPool)
            searchMasterRecycler.adapter = masterAdapter
            //searchMasterRecycler.setLinearListLayout(isHorizontal = false, nextRight = FOCUS_SELF)

            searchMasterRecycler.layoutManager = GridLayoutManager(context, 1)

            // Automatically search the specified query, this allows the app search to launch from intent
            var sq =
                arguments?.getString(SEARCH_QUERY) ?: savedInstanceState?.getString(SEARCH_QUERY)
            if (sq.isNullOrBlank()) {
                sq = MainActivity.nextSearchQuery
            }

            sq?.let { query ->
                if (query.isBlank()) return@let

                // Queries are dropped if you are submitted before layout finishes
                mainSearch.doOnLayout {
                    mainSearch.setQuery(query, true)
                }
                // Clear the query as to not make it request the same query every time the page is opened
                arguments?.remove(SEARCH_QUERY)
                savedInstanceState?.remove(SEARCH_QUERY)
                MainActivity.nextSearchQuery = null
            }
        }

        observe(searchViewModel.currentHistory) { list ->
            (binding.searchHistoryRecycler.adapter as? SearchHistoryAdaptor?)?.submitList(list)
             // Scroll to top to show newest items (list is sorted by newest first)
            if (list.isNotEmpty()) {
                binding.searchHistoryRecycler.scrollToPosition(0)
            }
        }

        // Observe search suggestions
        observe(searchViewModel.searchSuggestions) { suggestions ->
            val hasSuggestions = suggestions.isNotEmpty()
            binding.searchSuggestionsRecycler.isVisible = hasSuggestions
            (binding.searchSuggestionsRecycler.adapter as? SearchSuggestionAdapter?)?.submitList(suggestions)

            // On non-phone layouts, redirect focus and handle back button
            if (!isLayout(PHONE)) {
                if (hasSuggestions) {
                    binding.searchResultFilters.nextFocusDownId = R.id.search_suggestions_recycler
                    // Attach back button callback to clear suggestions
                    activity?.attachBackPressedCallback("SearchFragment") {
                        searchViewModel.clearSuggestions()
                    }
                } else {
                    // Reset to default focus target (history)
                    binding.searchResultFilters.nextFocusDownId = R.id.search_history_recycler
                    // Detach back button callback when no suggestions
                    activity?.detachBackPressedCallback("SearchFragment")
                }
            }
        }

        if (!trendingFetched) {
            trendingFetched = true
            ioSafe {
                val trending = SearchSuggestionApi.getTrending()
                main { refreshTrendingChipRow(trending) }
            }
        }

        searchViewModel.updateHistory()
    }
}
