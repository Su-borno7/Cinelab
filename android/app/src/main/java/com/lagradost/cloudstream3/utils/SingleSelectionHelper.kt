package com.lagradost.cloudstream3.utils

import android.app.Activity
import android.app.Dialog
import android.graphics.drawable.GradientDrawable
import android.text.Spanned
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.AbsListView
import android.widget.ArrayAdapter
import android.widget.BaseAdapter
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.core.view.isGone
import androidx.core.view.isVisible
import androidx.core.view.marginLeft
import androidx.core.view.marginRight
import androidx.core.view.marginTop
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.lagradost.cloudstream3.R
import com.lagradost.cloudstream3.databinding.BottomInputDialogBinding
import com.lagradost.cloudstream3.databinding.BottomSelectionDialogBinding
import com.lagradost.cloudstream3.databinding.BottomTextDialogBinding
import com.lagradost.cloudstream3.databinding.OptionsPopupTvBinding
import com.lagradost.cloudstream3.ui.settings.Globals.EMULATOR
import com.lagradost.cloudstream3.ui.settings.Globals.PHONE
import com.lagradost.cloudstream3.ui.settings.Globals.TV
import com.lagradost.cloudstream3.ui.settings.Globals.isLayout
import com.lagradost.cloudstream3.utils.ImageLoader.loadImage
import com.lagradost.cloudstream3.utils.UIHelper.dismissSafe
import com.lagradost.cloudstream3.utils.UIHelper.popupMenuNoIconsAndNoStringRes

object SingleSelectionHelper {
    fun Activity?.showOptionSelectStringRes(
        view: View?,
        poster: String?,
        options: List<Int>,
        tvOptions: List<Int> = listOf(),
        callback: (Pair<Boolean, Int>) -> Unit
    ) {
        if (this == null) return

        this.showOptionSelect(
            view,
            poster,
            options.map { this.getString(it) },
            tvOptions.map { this.getString(it) },
            callback
        )
    }

    private fun Activity?.showOptionSelect(
        view: View?,
        poster: String?,
        options: List<String>,
        tvOptions: List<String>,
        callback: (Pair<Boolean, Int>) -> Unit
    ) {
        if (this == null) return

        // This was temporarily removed until better UI is made
        /*if (isLayout(TV or EMULATOR)) {
            val binding = OptionsPopupTvBinding.inflate(layoutInflater)
            val dialog = AlertDialog.Builder(this, R.style.AlertDialogCustom)
                .setView(binding.root)
                .create()

            dialog.show()

            binding.listview1.let { listView ->
                listView.choiceMode = AbsListView.CHOICE_MODE_SINGLE
                listView.adapter =
                    ArrayAdapter<String>(this, R.layout.sort_bottom_single_choice_color).apply {
                        addAll(tvOptions)
                    }

                listView.setOnItemClickListener { _, _, i, _ ->
                    callback.invoke(Pair(true, i))
                    dialog.dismissSafe(this)
                }
            }

            binding.imageView.apply {
                isGone = poster.isNullOrEmpty()
                loadImage(poster)
            }
        } else {*/
        view?.popupMenuNoIconsAndNoStringRes(options.mapIndexed { index, s ->
            Pair(
                index,
                s
            )
        }) {
            callback(Pair(false, this.itemId))
        }
        //}
    }

    fun Activity?.showDialog(
        binding: BottomSelectionDialogBinding,
        dialog: Dialog,
        items: List<String>,
        selectedIndex: List<Int>,
        name: String,
        showApply: Boolean,
        isMultiSelect: Boolean,
        callback: (List<Int>) -> Unit,
        dismissCallback: () -> Unit,
        itemLayout: Int = R.layout.sort_bottom_single_choice
    ) {
        if (this == null) return

        val realShowApply = showApply || isMultiSelect
        val listView = binding.listview1
        val textView = binding.text1
        val applyButton = binding.applyBtt
        val cancelButton = binding.cancelBtt
        val applyHolder = binding.applyBttHolder

        if (isLayout(PHONE or EMULATOR) && dialog is BottomSheetDialog) {
            binding.dragHandle.isVisible = true
            listView.isNestedScrollingEnabled = true
        }

        applyHolder.isVisible = realShowApply
        if (!realShowApply) {
            val params = listView.layoutParams as LinearLayout.LayoutParams
            params.setMargins(listView.marginLeft, listView.marginTop, listView.marginRight, 0)
            listView.layoutParams = params
        }

        textView.text = name
        textView.isGone = name.isBlank()

        val arrayAdapter = ArrayAdapter<String>(this, itemLayout)
        arrayAdapter.addAll(items)

        listView.adapter = arrayAdapter
        if (isMultiSelect) {
            listView.choiceMode = AbsListView.CHOICE_MODE_MULTIPLE
        } else {
            listView.choiceMode = AbsListView.CHOICE_MODE_SINGLE
        }

        for (select in selectedIndex) {
            listView.setItemChecked(select, true)
        }

        selectedIndex.minOrNull()?.let {
            listView.setSelection(it)
        }

        //  var lastSelectedIndex = if(selectedIndex.isNotEmpty()) selectedIndex.first() else -1

        dialog.setOnDismissListener {
            dismissCallback.invoke()
        }

        listView.setOnItemClickListener { _, _, which, _ ->
            //  lastSelectedIndex = which
            if (realShowApply) {
                if (!isMultiSelect) {
                    listView.setItemChecked(which, true)
                }
            } else {
                callback.invoke(listOf(which))
                dialog.dismissSafe(this)
            }
        }
        if (realShowApply) {
            applyButton.setOnClickListener {
                val list = ArrayList<Int>()
                for (index in 0 until listView.count) {
                    if (listView.checkedItemPositions[index])
                        list.add(index)
                }
                callback.invoke(list)
                dialog.dismissSafe(this)
            }
            cancelButton.setOnClickListener {
                dialog.dismissSafe(this)
            }
        }
    }

    /** One row in the source health sheet shown on the details page. */
    data class SourceSheetItem(
        val name: String,
        val stats: String,
        /** 0 = unknown, 1 = good, 2 = unstable, 3 = failing */
        val health: Int,
        val isBest: Boolean,
    )

    private class SourceSheetAdapter(
        private val context: Activity,
        private val items: List<SourceSheetItem>,
        private val selectedIndex: Int,
    ) : BaseAdapter() {
        override fun getCount(): Int = items.size
        override fun getItem(position: Int): Any = items[position]
        override fun getItemId(position: Int): Long = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val view = convertView
                ?: LayoutInflater.from(context)
                    .inflate(R.layout.source_health_choice, parent, false)
            val item = items[position]

            val dotColor = when (item.health) {
                1 -> 0xFF30D158.toInt()   // green
                2 -> 0xFFFFD60A.toInt()   // amber
                3 -> 0xFFFF453A.toInt()   // red
                else -> 0xFF8E8E93.toInt() // unknown grey
            }
            view.findViewById<View>(R.id.health_dot).background =
                GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(dotColor)
                }
            view.findViewById<TextView>(R.id.source_name).text = item.name
            view.findViewById<TextView>(R.id.source_meta).text = item.stats
            view.findViewById<View>(R.id.best_source_label).isVisible = item.isBest
            view.findViewById<View>(R.id.source_selected_check).isVisible =
                position == selectedIndex
            return view
        }
    }

    /**
     * Bottom sheet listing every source for a title with a per-source health dot,
     * success stats and an accent "Best source" label on the top ranked entry.
     * Used instead of the plain single-choice list on the details page.
     */
    fun Activity?.showSourceSheet(
        items: List<SourceSheetItem>,
        selectedIndex: Int,
        name: String,
        dismissCallback: () -> Unit,
        callback: (Int) -> Unit,
    ) {
        if (this == null) return

        val binding: BottomSelectionDialogBinding = BottomSelectionDialogBinding.inflate(
            LayoutInflater.from(this)
        )

        val builder = BottomSheetDialog(this)
        builder.setContentView(binding.root)

        val listView = binding.listview1

        if (isLayout(PHONE or EMULATOR)) {
            binding.dragHandle.isVisible = true
            listView.isNestedScrollingEnabled = true
        }

        binding.applyBttHolder.isGone = true
        val params = listView.layoutParams as LinearLayout.LayoutParams
        params.setMargins(listView.marginLeft, listView.marginTop, listView.marginRight, 0)
        listView.layoutParams = params

        binding.text1.text = name
        binding.text1.isGone = name.isBlank()

        listView.choiceMode = AbsListView.CHOICE_MODE_SINGLE
        listView.adapter = SourceSheetAdapter(this, items, selectedIndex)
        if (selectedIndex in items.indices) {
            listView.setSelection(selectedIndex)
        }

        listView.setOnItemClickListener { _, view, which, _ ->
            view?.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK)
            callback.invoke(which)
            builder.dismissSafe(this)
        }

        builder.setOnDismissListener {
            dismissCallback.invoke()
        }

        builder.show()
    }

    private fun Activity?.showInputDialog(
        binding: BottomInputDialogBinding,
        dialog: Dialog,
        value: String,
        name: String,
        textInputType: Int?,
        callback: (String) -> Unit,
        dismissCallback: () -> Unit
    ) {
        if (this == null) return

        val inputView = binding.nginxTextInput
        val textView = binding.text1
        val applyButton = binding.applyBtt
        val cancelButton = binding.cancelBtt
        val applyHolder = binding.applyBttHolder

        applyHolder.isVisible = true
        textView.text = name

        if (textInputType != null) {
            inputView.inputType = textInputType // 16 for website url input type
        }
        inputView.setText(value, TextView.BufferType.EDITABLE)


        applyButton.setOnClickListener {
            callback.invoke(inputView.text.toString())  // try to save the setting, using callback
            dialog.dismissSafe(this)
        }

        cancelButton.setOnClickListener {  // just dismiss
            dialog.dismissSafe(this)
        }

        dialog.setOnDismissListener {
            dismissCallback.invoke()
        }

    }

    fun Activity?.showMultiDialog(
        items: List<String>,
        selectedIndex: List<Int>,
        name: String,
        dismissCallback: () -> Unit,
        callback: (List<Int>) -> Unit,
    ) {
        if (this == null) return

        val binding: BottomSelectionDialogBinding = BottomSelectionDialogBinding.inflate(
            LayoutInflater.from(this)
        )
        val builder =
            AlertDialog.Builder(this, R.style.AlertDialogCustom)
                .setView(binding.root)

        val dialog = builder.create()
        dialog.show()
        showDialog(
            binding,
            dialog,
            items,
            selectedIndex,
            name,
            showApply = true,
            isMultiSelect = true,
            callback,
            dismissCallback
        )
    }

    fun Activity?.showDialog(
        items: List<String>,
        selectedIndex: Int,
        name: String,
        showApply: Boolean,
        dismissCallback: () -> Unit,
        callback: (Int) -> Unit,
    ) {
        if (this == null) return

        val binding: BottomSelectionDialogBinding = BottomSelectionDialogBinding.inflate(
            LayoutInflater.from(this)
        )
        val builder =
            AlertDialog.Builder(this, R.style.AlertDialogCustom)
                .setView(binding.root)

        val dialog = builder.create()
        dialog.show()


        showDialog(
            binding,
            dialog,
            items,
            listOf(selectedIndex),
            name,
            showApply,
            false,
            { if (it.isNotEmpty()) callback.invoke(it.first()) },
            dismissCallback
        )
    }

    /** Only for a low amount of items */
    fun Activity?.showBottomDialog(
        items: List<String>,
        selectedIndex: Int,
        name: String,
        showApply: Boolean,
        dismissCallback: () -> Unit,
        callback: (Int) -> Unit,
    ) {
        if (this == null) return

        val binding: BottomSelectionDialogBinding = BottomSelectionDialogBinding.inflate(
            LayoutInflater.from(this)
        )

        val builder =
            BottomSheetDialog(this)
        builder.setContentView(binding.root)

        builder.show()
        showDialog(
            binding,
            builder,
            items,
            listOf(selectedIndex),
            name,
            showApply,
            false,
            { if (it.isNotEmpty()) callback.invoke(it.first()) },
            dismissCallback
        )
    }

    fun Activity.showBottomDialogInstant(
        items: List<String>,
        name: String,
        dismissCallback: () -> Unit,
        callback: (Int) -> Unit,
    ): BottomSheetDialog {
        val builder =
            BottomSheetDialog(this)

        val binding: BottomSelectionDialogBinding = BottomSelectionDialogBinding.inflate(
            LayoutInflater.from(this)
        )

        //builder.setContentView(R.layout.bottom_selection_dialog_direct)
        builder.setContentView(binding.root)
        builder.show()
        showDialog(
            binding,
            builder,
            items,
            emptyList(),
            name,
            showApply = false,
            isMultiSelect = false,
            callback = { if (it.isNotEmpty()) callback.invoke(it.first()) },
            dismissCallback = dismissCallback,
            itemLayout = R.layout.sort_bottom_single_choice_no_checkmark
        )
        return builder
    }

    fun Activity.showNginxTextInputDialog(
        name: String,
        value: String,
        textInputType: Int?,
        dismissCallback: () -> Unit,
        callback: (String) -> Unit,
    ) {
        val builder = BottomSheetDialog(this)

        val binding: BottomInputDialogBinding = BottomInputDialogBinding.inflate(
            LayoutInflater.from(this)
        )

        builder.setContentView(binding.root)

        builder.show()
        showInputDialog(
            binding,
            builder,
            value,
            name,
            textInputType,  // type is a uri
            callback,
            dismissCallback
        )
    }

    fun Activity.showBottomDialogText(
        title: String,
        text: Spanned,
        dismissCallback: () -> Unit
    ) {
        val binding = BottomTextDialogBinding.inflate(layoutInflater)
        val dialog = BottomSheetDialog(this)

        dialog.setContentView(binding.root)

        binding.dialogTitle.text = title
        binding.dialogText.text = text

        dialog.setOnDismissListener {
            dismissCallback.invoke()
        }

        dialog.show()
    }
}
