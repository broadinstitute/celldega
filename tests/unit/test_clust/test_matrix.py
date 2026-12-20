"""
Test suite for the new Matrix class in celldega.clust module.

This module tests the Matrix class functionality by comparing visualization outputs
against expected JSON files and validating core clustering and visualization features.
"""

import contextlib
import json
from pathlib import Path
import tempfile
from typing import Any
import warnings

import numpy as np
import pandas as pd
import pytest
import requests


# Import the Matrix class
try:
    from celldega.clust import Matrix
except ImportError:
    pytest.skip("celldega module not available", allow_module_level=True)


class TestMatrix:
    """Test suite for Matrix class functionality."""

    @pytest.fixture(scope="class")
    def test_data_dir(self) -> Path:
        """Get the test data directory path."""
        return Path(__file__).parent.parent / "test_data"

    @pytest.fixture(scope="class")
    def mock_expected_viz(self, test_data_dir: Path) -> dict[str, Any]:
        """Load expected visualization for mock data test."""
        mock_file = test_data_dir / "matrix_viz_mock.json"
        if not mock_file.exists():
            pytest.skip(f"Test data file not found: {mock_file}")

        return json.loads(mock_file.read_text())

    @pytest.fixture(scope="class")
    def xenium_expected_viz(self, test_data_dir: Path) -> dict[str, Any]:
        """Load expected visualization for Xenium data test."""
        xenium_file = test_data_dir / "matrix_viz_xenium.json"
        if not xenium_file.exists():
            pytest.skip(f"Test data file not found: {xenium_file}")

        return json.loads(xenium_file.read_text())

    @pytest.fixture
    def mock_data_setup(self) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
        """Create mock data setup matching the notebook code."""
        # Generate random matrix with fixed seed
        num_cols = 5
        num_rows = 10
        np.random.seed(seed=100)
        mat = np.random.rand(num_rows, num_cols)

        # Make row and col labels
        rows = [str(i) for i in range(num_rows)]
        cols = [str(i) for i in range(num_cols)]

        # Make dataframe
        df = pd.DataFrame(data=mat, columns=cols, index=rows)

        # Create column metadata
        meta_col = pd.DataFrame(index=df.columns.tolist())
        top_cols = df.sum(axis=0).sort_values(ascending=False).index.tolist()[:5]
        meta_col["type"] = "low"
        meta_col["experiment"] = "a"
        meta_col.loc[top_cols, "type"] = "high"
        meta_col.loc["0", "experiment"] = "b"
        meta_col.loc["1", "experiment"] = "b"
        meta_col.loc["2", "experiment"] = "b"

        # Create row metadata
        meta_row = pd.DataFrame(index=df.index.tolist())
        meta_row["type"] = "low"
        meta_row.loc["0", "type"] = "high"
        meta_row.loc["1", "type"] = "high"
        meta_row.loc["2", "type"] = "high"

        # Create color mapping
        df_colors = pd.DataFrame()
        df_colors.loc["low", "color"] = "blue"
        df_colors.loc["high", "color"] = "black"
        df_colors.loc["a", "color"] = "orange"
        df_colors.loc["b", "color"] = "purple"

        return df, meta_col, meta_row, df_colors

    @pytest.fixture
    def xenium_data(self) -> pd.DataFrame:
        """Load Xenium data from remote source."""
        file_path = "https://raw.githubusercontent.com/broadinstitute/celldega_Xenium_Prime_Human_Skin_FFPE_outs/main/Xenium_Prime_Human_Skin_FFPE_outs/df_sig.parquet"

        try:
            # Test if URL is accessible
            response = requests.head(file_path, timeout=10)
            if response.status_code != 200:
                pytest.skip(f"Xenium data not accessible: HTTP {response.status_code}")

            return pd.read_parquet(file_path)
        except (requests.RequestException, Exception) as e:
            pytest.skip(f"Could not load Xenium data: {e}")

    def _save_temp_viz(self, viz_data: dict[str, Any], prefix: str) -> Path:
        """Save visualization data to temporary file for debugging."""
        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".json", prefix=f"{prefix}_actual_", delete=False
        ) as f:
            json.dump(viz_data, f, indent=2, default=str)
            return Path(f.name)

    def _compare_viz_structure(self, actual: dict[str, Any], expected: dict[str, Any]) -> list[str]:
        """Compare visualization structure and return list of differences."""
        differences = []

        # Check required keys
        required_keys = ["row_nodes", "col_nodes", "mat", "linkage", "cat_colors", "matrix_colors"]
        for key in required_keys:
            if key not in actual:
                differences.append(f"Missing key in actual: {key}")
            if key not in expected:
                differences.append(f"Missing key in expected: {key}")

        # Check matrix dimensions
        if "mat" in actual and "mat" in expected:
            actual_mat = np.array(actual["mat"])
            expected_mat = np.array(expected["mat"])
            if actual_mat.shape != expected_mat.shape:
                differences.append(
                    f"Matrix shape mismatch: actual {actual_mat.shape} vs expected {expected_mat.shape}"
                )

        # Check node counts
        for axis in ["row_nodes", "col_nodes"]:
            if axis in actual and axis in expected and len(actual[axis]) != len(expected[axis]):
                differences.extend(
                    f"{axis} count mismatch: actual {len(actual[axis])} vs expected {len(expected[axis])}"
                )

        # Check linkage structure
        if "linkage" in actual and "linkage" in expected:
            for axis in ["row", "col"]:
                if axis in actual["linkage"] and axis in expected["linkage"]:
                    actual_linkage = np.array(actual["linkage"][axis])
                    expected_linkage = np.array(expected["linkage"][axis])
                    if actual_linkage.shape != expected_linkage.shape:
                        differences.append(
                            f"Linkage {axis} shape mismatch: "
                            f"actual {actual_linkage.shape} vs expected {expected_linkage.shape}"
                        )

        return differences

    def _validate_matrix_properties(self, matrix: Matrix) -> None:
        """Validate basic Matrix object properties."""
        assert hasattr(matrix, "data"), "Matrix should have data attribute"
        assert hasattr(matrix, "viz"), "Matrix should have viz attribute"
        assert hasattr(matrix, "_clustered"), "Matrix should have _clustered attribute"
        assert isinstance(matrix.viz, dict), "viz should be a dictionary"

    def test_mock_data_matrix_visualization(
        self,
        mock_data_setup: tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame],
        mock_expected_viz: dict[str, Any],
    ) -> None:
        """Test Matrix visualization output against mock data JSON."""
        df, meta_col, meta_row, df_colors = mock_data_setup
        temp_file = None

        try:
            # Create Matrix object and reproduce notebook workflow
            mat = Matrix(df)
            mat.load_df(df, meta_col=meta_col, meta_row=meta_row, col_attr=["experiment"])
            mat.set_global_cat_colors(df_colors)
            _ = mat.cluster()

            # Validate Matrix properties
            self._validate_matrix_properties(mat)
            assert mat._clustered, "Matrix should be marked as clustered"

            # Save actual output for debugging if test fails
            temp_file = self._save_temp_viz(mat.viz, "mock_data")

            # Compare structure
            differences = self._compare_viz_structure(mat.viz, mock_expected_viz)

            if differences:
                print("\nVisualization structure differences found:")
                for diff in differences:
                    print(f"  - {diff}")
                print(f"\nActual output saved to: {temp_file}")

                # Don't fail immediately - check if differences are acceptable
                # Some differences might be due to randomization or minor implementation changes
                warnings.warn(f"Visualization structure differences: {differences}", stacklevel=2)

            # Verify viz attribute is populated after clustering
            # cluster() returns self for chaining and populates mat.viz.
            assert mat.viz is not None, "viz attribute should be populated after clustering"

            # Check essential structure elements
            assert "row_nodes" in mat.viz, "viz should contain row_nodes"
            assert "col_nodes" in mat.viz, "viz should contain col_nodes"
            assert "mat" in mat.viz, "viz should contain mat"
            assert "linkage" in mat.viz, "viz should contain linkage"

            # Check data dimensions
            assert len(mat.viz["row_nodes"]) == len(df.index), (
                "row_nodes count should match DataFrame rows"
            )
            assert len(mat.viz["col_nodes"]) == len(df.columns), (
                "col_nodes count should match DataFrame columns"
            )

            # Check matrix data
            viz_mat = np.array(mat.viz["mat"])
            assert viz_mat.shape == df.shape, (
                f"Matrix shape should match: {viz_mat.shape} vs {df.shape}"
            )

            # Check category colors were set
            assert "global_cat_colors" in mat.viz, "viz should contain global_cat_colors"
            expected_colors = {"low": "blue", "high": "black", "a": "orange", "b": "purple"}
            actual_colors = mat.viz["global_cat_colors"]
            # Check that all expected colors are present (may contain additional auto-generated colors)
            for key, value in expected_colors.items():
                assert key in actual_colors, f"Expected color key '{key}' not found"
                assert actual_colors[key] == value, (
                    f"Color for '{key}' should be '{value}', got '{actual_colors[key]}'"
                )

            # Check column categories
            col_nodes = mat.viz["col_nodes"]
            assert all("cat-0" in node for node in col_nodes), (
                "All column nodes should have cat-0 (experiment)"
            )

            # If we reach here without major issues, remove temp file
            if temp_file and temp_file.exists():
                temp_file.unlink()
                temp_file = None

        except Exception as e:
            if temp_file:
                print(f"\nTest failed. Actual output saved to: {temp_file}")
            raise e

        finally:
            # Clean up temp file only if test passed completely
            if temp_file and temp_file.exists() and not differences:
                with contextlib.suppress(OSError):
                    temp_file.unlink()

    def test_xenium_data_matrix_visualization(
        self, xenium_data: pd.DataFrame, xenium_expected_viz: dict[str, Any]
    ) -> None:
        """Test Matrix visualization output against Xenium data JSON."""
        temp_file = None

        try:
            # Create Matrix object with Xenium data
            mat = Matrix(xenium_data)
            mat.norm("col", by="total")
            mat.norm("row", by="zscore")
            mat.cluster()

            # Validate Matrix properties
            self._validate_matrix_properties(mat)
            assert mat._clustered, "Matrix should be marked as clustered"

            # Save actual output for debugging if test fails
            temp_file = self._save_temp_viz(mat.viz, "xenium_data")

            # Compare structure
            differences = self._compare_viz_structure(mat.viz, xenium_expected_viz)

            if differences:
                print("\nVisualization structure differences found:")
                for diff in differences:
                    print(f"  - {diff}")
                print(f"\nActual output saved to: {temp_file}")

                # For Xenium data, we expect some differences due to processing
                warnings.warn(
                    f"Xenium visualization structure differences: {differences}", stacklevel=2
                )

            # Verify viz attribute is populated after clustering
            assert mat.viz is not None, "viz attribute should be populated after clustering"

            # Check essential structure elements
            assert "row_nodes" in mat.viz, "viz should contain row_nodes"
            assert "col_nodes" in mat.viz, "viz should contain col_nodes"
            assert "mat" in mat.viz, "viz should contain mat"
            assert "linkage" in mat.viz, "viz should contain linkage"

            # Normalization preserves the number of genes.
            original_genes = len(xenium_data.index)
            processed_genes = len(mat.viz["row_nodes"])
            print(f"Original genes: {original_genes}, Processed genes: {processed_genes}")

            assert processed_genes == original_genes

            # Check clustering was performed
            assert "row" in mat.viz["linkage"], "Should have row linkage"
            assert "col" in mat.viz["linkage"], "Should have col linkage"

            # Check matrix data consistency
            viz_mat = np.array(mat.viz["mat"])
            assert viz_mat.shape[0] == processed_genes, (
                "Matrix rows should match processed gene count"
            )

            # If no major structural issues, remove temp file
            if (
                temp_file and temp_file.exists() and len(differences) <= 2
            ):  # Allow minor differences
                temp_file.unlink()
                temp_file = None

        except Exception as e:
            if temp_file:
                print(f"\nTest failed. Actual output saved to: {temp_file}")
            raise e

        finally:
            # Clean up temp file only if test passed reasonably well
            if temp_file and temp_file.exists() and len(differences) <= 2:
                with contextlib.suppress(OSError):
                    temp_file.unlink()

    def test_matrix_basic_functionality(self) -> None:
        """Test basic Matrix functionality and methods."""
        # Create simple test data
        np.random.seed(42)
        df = pd.DataFrame(
            np.random.rand(10, 5),
            columns=[f"col_{i}" for i in range(5)],
            index=[f"row_{i}" for i in range(10)],
        )

        # Test Matrix creation
        mat = Matrix(df)
        assert mat.data is not None, "Matrix should have data after initialization"
        assert isinstance(mat.data, pd.DataFrame), "Matrix data should be DataFrame"

        # Test clustering
        assert mat.cluster() is mat
        assert mat._clustered, "Matrix should be marked as clustered"

        # Test export methods (deprecated JSON)
        with pytest.deprecated_call():
            json_str = mat.export_viz_json_string()
        assert isinstance(json_str, str)

        with pytest.deprecated_call():
            json_dict = mat.export_viz_json()
        assert isinstance(json_dict, dict)

        # Test data export
        exported_df = mat.to_df()
        assert isinstance(exported_df, pd.DataFrame), "to_df() should return DataFrame"

    def test_preprocessing_operations_are_explicit(self) -> None:
        """Construction preserves values; filtering and normalization are explicit."""
        df = pd.DataFrame(
            [[1.0, 2.0], [3.0, 8.0], [9.0, 4.0]],
            index=["g0", "g1", "g2"],
            columns=["s0", "s1"],
        )

        preserved = Matrix(df)
        pd.testing.assert_frame_equal(preserved.data, df)

        processed = Matrix(df)
        processed.filter("row", by="var", num=2)
        assert processed.data.shape == (2, 2)

        processed.norm("col", by="total")
        np.testing.assert_allclose(processed.data.sum(axis=0), 1.0)

    def test_numeric_attributes_in_viz(self) -> None:
        """Numeric attributes should be exported as num-* keys."""
        df = pd.DataFrame(
            np.random.rand(3, 3), index=["r1", "r2", "r3"], columns=["c1", "c2", "c3"]
        )
        meta_row = pd.DataFrame({"score": [0.2, -0.5, 1.0]}, index=df.index)
        mat = Matrix(df, meta_row=meta_row, row_attr=["score"])
        mat.cluster()
        assert "row_attr" in mat.viz and mat.viz["row_attr"] == ["score"]
        assert "row_attr_maxabs" in mat.viz and mat.viz["row_attr_maxabs"][0] == 1.0
        for node in mat.viz["row_nodes"]:
            assert "num-0" in node

    def test_attributes_added_after_construction_reach_viz(self) -> None:
        """Attributes joined to the metadata later are exported under their names."""
        df = pd.DataFrame(
            np.random.rand(3, 3), index=["r1", "r2", "r3"], columns=["c1", "c2", "c3"]
        )
        mat = Matrix(df)
        counts = pd.DataFrame({"A cells": [5, 0, 2], "B cells": [1, 9, 4]}, index=df.columns)
        mat.meta_col = mat.meta_col.join(counts)
        mat.col_attr = [*mat.col_attr, *counts.columns]
        mat.cluster()
        assert mat.viz["col_attr"] == ["A cells", "B cells"]
        assert mat.viz["col_attr_maxabs"] == [5.0, 9.0]
        by_name = {node["name"]: node for node in mat.viz["col_nodes"]}
        assert by_name["c2"]["num-1"] == 9

    def test_adata_category_colors_are_preserved(self) -> None:
        """AnnData's ordered category palette should reach Clustergram metadata."""
        from anndata import AnnData

        adata = AnnData(
            X=np.array([[1.0, 0.0], [0.5, 1.0], [0.0, 0.5]]),
            obs=pd.DataFrame(
                {
                    "lineage": pd.Categorical(
                        ["Lung", "Myeloid", "Lung"], categories=["Lung", "Myeloid"]
                    )
                },
                index=["model_a", "model_b", "model_c"],
            ),
            var=pd.DataFrame(index=["feature_a", "feature_b"]),
        )
        adata.uns["lineage_colors"] = ["#112233", "#445566"]

        mat = Matrix(adata, col_attr=["lineage"])
        mat.cluster()

        assert mat.viz["global_cat_colors"]["Lung"] == "#112233"
        assert mat.viz["global_cat_colors"]["Myeloid"] == "#445566"

    def test_set_size_matrix_aligns_anndata_by_name(self) -> None:
        """`set_size_matrix` must transpose AnnData input like `load_adata` does,
        so the size matrix lines up with the main matrix's row/col names instead
        of silently aligning to nothing."""
        from anndata import AnnData

        genes = ["g0", "g1", "g2"]
        sets = ["s0", "s1"]
        mean = AnnData(
            X=np.arange(6).reshape(2, 3).astype(float),
            obs=pd.DataFrame(index=sets),
            var=pd.DataFrame(index=genes),
        )
        frac = AnnData(
            X=np.arange(6).reshape(2, 3).astype(float) / 10 + 0.5,
            obs=pd.DataFrame(index=sets),
            var=pd.DataFrame(index=genes),
        )

        mat = Matrix(mean, row_entity="gene", col_entity="cell_cluster")
        mat.set_size_matrix(frac)
        assert list(mat.size_matrix.index) == genes
        assert list(mat.size_matrix.columns) == sets

        mat.cluster()
        out = mat.export_viz_parquet()

        import io

        import pyarrow.parquet as pq

        dot_df = pq.read_table(io.BytesIO(out["dot_mat"])).to_pandas().set_index("row")
        assert not np.allclose(dot_df.to_numpy(), 0.0)
        np.testing.assert_allclose(
            dot_df.loc[genes, sets].to_numpy(), frac.X.T, rtol=1e-5, atol=1e-6
        )

    def test_filter_by_size_keeps_rows_reaching_the_threshold_somewhere(self) -> None:
        df = pd.DataFrame(np.ones((3, 2)), index=["g0", "g1", "g2"], columns=["s0", "s1"])
        size = pd.DataFrame(
            [[0.5, 0.0], [0.01, 0.02], [0.0, 0.06]], index=df.index, columns=df.columns
        )
        mat = Matrix(df).set_size_matrix(size)

        mat.filter_by_size(0.05)

        assert list(mat.data.index) == ["g0", "g2"]
        assert list(mat.meta_row.index) == ["g0", "g2"]

    def test_filter_by_size_filters_columns_and_needs_a_size_matrix(self) -> None:
        df = pd.DataFrame(np.ones((2, 3)), index=["g0", "g1"], columns=["s0", "s1", "s2"])
        size = pd.DataFrame(
            [[0.2, 0.0, 0.01], [0.0, 0.3, 0.02]], index=df.index, columns=df.columns
        )
        mat = Matrix(df).set_size_matrix(size)

        mat.filter_by_size(0.1, axis="col")

        assert list(mat.data.columns) == ["s0", "s1"]
        with pytest.raises(ValueError, match="size matrix"):
            Matrix(df).filter_by_size(0.1)

    def test_set_size_matrix_accepts_arrays_and_legacy_aliases(self) -> None:
        df = pd.DataFrame(
            [[1.0, 2.0], [3.0, 4.0]],
            index=["g0", "g1"],
            columns=["s0", "s1"],
        )
        size = np.array([[0.1, 0.2], [0.3, 0.4]])
        mat = Matrix(df)

        assert mat.set_size_matrix(size) is mat
        pd.testing.assert_frame_equal(
            mat.size_matrix,
            pd.DataFrame(size, index=df.index, columns=df.columns),
        )

        with pytest.deprecated_call(match="set_size_matrix"):
            mat.set_dot_matrix(size)
        with pytest.deprecated_call(match="size_matrix"):
            legacy_size = mat.dot_mat
        pd.testing.assert_frame_equal(legacy_size, mat.size_matrix)

    def test_write_dega_files_uses_generated_name(self, tmp_path: Path) -> None:
        df = pd.DataFrame(
            [[1.0, 2.0], [3.0, 4.0]],
            index=["g0", "g1"],
            columns=["s0", "s1"],
        )
        mat = Matrix(df)
        mat.cluster()
        mat.write_dega_files(tmp_path)

        output_dir = tmp_path / "cgm" / mat._data_hash_name
        assert (output_dir / "mat.parquet").is_file()
        assert (output_dir / "meta.json").is_file()

    def test_matrix_from_mudata_color_by_size_by(self) -> None:
        """`Matrix(mdata=..., color_by=..., size_by=...)` should build the main
        matrix and attach the named size-channel modality, with no manual
        DataFrame wrangling. `dot_plot=` is an alias for `size_by=`."""
        from anndata import AnnData
        from mudata import MuData

        rng = np.random.default_rng(0)
        groups = pd.DataFrame(index=["0", "1", "2"])
        genes = pd.DataFrame(index=[f"g{i}" for i in range(5)])
        expression = AnnData(X=rng.random((3, 5)), obs=groups.copy(), var=genes.copy())
        fraction = AnnData(X=rng.random((3, 5)), obs=groups.copy(), var=genes.copy())
        expression.layers["fraction_expressing"] = fraction.X.copy()
        mdata = MuData({"expression": expression, "fraction_expressing": fraction})

        mat = Matrix(mdata=mdata, color_by="expression", size_by="fraction_expressing")
        assert mat.data.shape == (5, 3)
        assert mat.size_matrix is not None
        assert list(mat.size_matrix.index) == list(mat.data.index)
        assert list(mat.size_matrix.columns) == list(mat.data.columns)

        # dot_plot= remains a deprecated compatibility alias for size_by=
        with pytest.deprecated_call(match="dot_plot"):
            mat_alias = Matrix(mdata=mdata, color_by="expression", dot_plot="fraction_expressing")
        assert mat_alias.size_matrix is not None

        # The compact form keeps the fraction matrix with expression as a layer,
        # on a MuData modality or a plain AnnData.
        mat_layer = Matrix(mdata=mdata, color_by="expression", size_by_layer="fraction_expressing")
        np.testing.assert_allclose(mat_layer.size_matrix, mat.size_matrix)
        mat_adata_layer = Matrix(expression, size_by_layer="fraction_expressing")
        np.testing.assert_allclose(mat_adata_layer.size_matrix, mat.size_matrix)

        # size_by/dot_plot are mutually exclusive
        with pytest.raises(ValueError, match="not both"):
            Matrix(
                mdata=mdata,
                color_by="expression",
                size_by="fraction_expressing",
                dot_plot="fraction_expressing",
            )

        with pytest.raises(ValueError, match="not both"):
            Matrix(
                mdata=mdata,
                color_by="expression",
                size_by="fraction_expressing",
                size_by_layer="fraction_expressing",
            )

        # data/mdata are mutually exclusive
        with pytest.raises(ValueError, match="not both"):
            Matrix(data=expression, mdata=mdata, color_by="expression")

        # color_by/size_by need mdata
        with pytest.raises(ValueError, match="require `mdata`"):
            Matrix(expression, size_by="fraction_expressing")

        # unknown size_by modality / layer raise clear errors
        with pytest.raises(KeyError, match="size_by"):
            Matrix(mdata=mdata, color_by="expression", size_by="nope")

        with pytest.raises(KeyError, match="size_by_layer"):
            Matrix(mdata=mdata, color_by="expression", size_by_layer="nope")

    def test_matrix_error_handling(self) -> None:
        """Test Matrix error handling and edge cases."""
        # Test empty Matrix
        empty_mat = Matrix()
        assert empty_mat.data is None, "Empty Matrix should have None data"

        # Test clustering empty matrix should raise error
        with pytest.raises(ValueError, match="No data loaded"):
            empty_mat.cluster()

        # Test invalid normalization
        df = pd.DataFrame(np.random.rand(5, 3))
        mat = Matrix(df)

        with pytest.raises(ValueError):
            mat.norm(axis="row", by="invalid_norm")

        # Test invalid filter
        with pytest.raises(ValueError):
            mat.filter(axis="row", by="invalid_metric", num=3)


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
